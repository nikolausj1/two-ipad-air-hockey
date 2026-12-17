// Rec Room menu look `room`: The Room, improved (dev/concepts-3/room.html turned into a module).
// A lamplit hexagonal room, the six games around a rug. Drag to look around; a tap on a game (or its
// label) glides the camera in and its loop of play runs; a second tap, or Play, picks it. With a game
// in focus, Back (it reads "Back") steps out again, and two faint labels at the sides name the
// games next door. A wall the camera has gone behind drops to a kerb so it never hides the games.
// Contract: docs/rec-room/CONTRACT-menu.md. DOM only inside root, CSS prefixed `.ml-room`.

import { GAMES } from '../dev/concepts-2/minis/core.js';
import { boxGeometry, planeGeometry, mergeGeometry, transformGeometry, latheGeometry, cylinderGeometry, canvas2d, rng, mat4 } from '../gl/kit.js';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const IDS = GAMES.map((g) => (typeof g === 'string' ? g : g.id));

const CSS = `
.ml-room { --font: "Avenir Next", "Avenir", Futura, "Trebuchet MS", ui-rounded, system-ui, sans-serif;
  --bottle: #0b2a20; --bottle-2: #123a2d; --deep: #071a14; --cream: #f6ebd0; --cream-dim: #d3c6a6; --ink: #0f3328; --brass: #c9a04a; --pop: #ffb62e; --red: #e0472d;
  --safe-t: env(safe-area-inset-top, 0px); --safe-l: env(safe-area-inset-left, 0px); --safe-r: env(safe-area-inset-right, 0px);
  display: flex; flex-direction: column; background: var(--deep); color: var(--cream); font-family: var(--font); -webkit-text-size-adjust: 100%; outline: none; }
.ml-room *, .ml-room *::before, .ml-room *::after { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
.ml-room button { font: inherit; color: inherit; }
.ml-room button:focus-visible, .ml-room .view:focus-visible { outline: 3px solid var(--pop); outline-offset: 3px; }
.ml-room .sr { position: absolute; top: 0; left: 0; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

.ml-room .view { position: relative; flex: 1 1 0; min-height: 0; overflow: hidden; outline-offset: -3px;
  background: radial-gradient(90% 70% at 50% 48%, #1e5440 0%, #0f3b2d 45%, #08221a 100%); }
.ml-room .view canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; opacity: 0; transition: opacity 1.1s ease .1s; touch-action: none; cursor: grab; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.ml-room .view.ready canvas { opacity: 1; }
.ml-room .view.dragging canvas { cursor: grabbing; }
.ml-room .view::after { content: ""; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(180deg, rgba(5,20,15,.9) 0, rgba(5,20,15,.55) 56px, rgba(5,20,15,0) 110px); }

.ml-room .top { position: absolute; z-index: 5; left: 0; right: 0; top: 0; padding: calc(var(--safe-t) + 10px) calc(var(--safe-r) + 14px) 0 calc(var(--safe-l) + 12px);
  display: flex; align-items: flex-start; justify-content: space-between; pointer-events: none; }
.ml-room .top > * { pointer-events: auto; }
.ml-room .back { height: 44px; min-width: 44px; padding: 0 16px 0 10px; border-radius: 22px; border: 2px solid rgba(246,235,208,.55); background: rgba(8,28,21,.55);
  display: inline-flex; align-items: center; gap: 4px; font-weight: 700; font-size: 16px; letter-spacing: .02em; cursor: pointer; white-space: nowrap; }
.ml-room .back svg { width: 20px; height: 20px; flex: none; }
.ml-room .back:active { transform: scale(.96); }
.ml-room .lockup { text-align: right; line-height: 1; padding-top: 1px; }
.ml-room .wordmark { margin: 0; font-weight: 900; font-size: 29px; letter-spacing: .075em; color: var(--cream); text-shadow: 0 2px 0 rgba(0,0,0,.35); }
.ml-room .wordmark b { color: var(--pop); font-weight: 900; }
.ml-room .stripes { display: flex; flex-direction: column; gap: 2px; margin: 5px 0 6px auto; width: 100%; }
.ml-room .stripes i { display: block; height: 3px; border-radius: 2px; }
.ml-room .stripes i:nth-child(1) { background: var(--red); } .ml-room .stripes i:nth-child(2) { background: #f58a2a; } .ml-room .stripes i:nth-child(3) { background: var(--pop); }
.ml-room .rm-tagline { margin: 0; font-size: 10.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: var(--cream-dim); white-space: nowrap; }

.ml-room .labels { position: absolute; inset: 0; z-index: 3; pointer-events: none; opacity: 0; transition: opacity .8s ease .5s; }
.ml-room .view.ready .labels { opacity: 1; }
.ml-room .tag { position: absolute; left: 0; top: 0; z-index: 3; min-height: 44px; min-width: 44px; padding: 0; border: 0; background: none; cursor: pointer; pointer-events: auto; will-change: transform; touch-action: none; display: flex; align-items: center; justify-content: center; }
.ml-room .tag .face { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 28px; padding: 2px 10px; border-radius: 12px; white-space: nowrap;
  background: linear-gradient(180deg, #fdf5df 0%, #eedfb8 100%); color: var(--ink); font-weight: 800; font-size: 13px; line-height: 1.1; letter-spacing: .01em;
  box-shadow: 0 0 0 2px var(--brass), 0 0 0 3.5px rgba(34,18,4,.6), inset 0 1.5px 0 #fff, 0 6px 12px rgba(0,0,0,.5); transition: transform .12s ease, background .25s ease; }
.ml-room .tag .face::after { content: ""; position: absolute; left: calc(50% - 6px); bottom: -9px; width: 0; height: 0; border: 6px solid transparent; border-top-color: var(--cream); border-bottom-width: 0; }
.ml-room .tag:active .face { transform: scale(.94); }
.ml-room .tag[aria-pressed="true"] .face { min-height: 36px; padding: 2px 14px; font-size: 15.5px; background: var(--fill, var(--pop)); color: var(--on, var(--ink)); box-shadow: 0 0 0 2px #fff6dc, 0 0 0 4px rgba(34,18,4,.6), 0 8px 18px rgba(0,0,0,.55); }
.ml-room .tag.gone { visibility: hidden; pointer-events: none; }
.ml-room .tag .rm-stamp { display: none; font-size: 10.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; }
.ml-room .tag.off { cursor: default; pointer-events: none; }
.ml-room .tag.off .face { background: linear-gradient(180deg, #a19d86 0%, #8c8870 100%); color: #26241c; box-shadow: 0 0 0 2px #4a4638, 0 0 0 3.5px rgba(10,8,4,.6), 0 6px 12px rgba(0,0,0,.5); padding: 3px 10px; }
.ml-room .tag.off .face::after { border-top-color: #8c8870; }
.ml-room .tag.off .rm-stamp { display: block; color: #1c1a14; }

.ml-room .hint { position: absolute; z-index: 4; left: 50%; bottom: 16px; transform: translateX(-50%); max-width: calc(100% - 24px); padding: 10px 18px; border-radius: 22px; background: rgba(8,28,21,.8); border: 2px solid rgba(246,235,208,.55);
  font-weight: 800; font-size: 15px; letter-spacing: .03em; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity .6s ease; display: flex; gap: 8px; align-items: center; }
.ml-room .hint.show { opacity: 1; }
.ml-room .hint svg { width: 22px; height: 22px; }

.ml-room .near { position: absolute; z-index: 4; top: 0; max-width: 38%; min-height: 44px; min-width: 44px; padding: 0; border: 0; background: none; cursor: pointer; display: flex; align-items: center; touch-action: manipulation;
  opacity: 0; visibility: hidden; transition: opacity .35s ease, visibility 0s linear .35s; will-change: transform; }
.ml-room .near.prev { left: calc(var(--safe-l) + 7px); justify-content: flex-start; }
.ml-room .near.next { right: calc(var(--safe-r) + 7px); justify-content: flex-end; }
.ml-room .near.show { opacity: .6; visibility: visible; transition-delay: .3s, 0s; }
.ml-room .near.show:active, .ml-room .near.show:focus-visible { opacity: 1; }
.ml-room .near .face { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; min-height: 28px; padding: 2px 9px; border-radius: 12px; white-space: nowrap;
  background: linear-gradient(180deg, #fdf5df 0%, #eedfb8 100%); color: var(--ink); font-weight: 800; font-size: 13px; line-height: 1.1; letter-spacing: .01em;
  box-shadow: 0 0 0 2px var(--brass), 0 0 0 3.5px rgba(34,18,4,.6), 0 6px 12px rgba(0,0,0,.5); }
.ml-room .near .nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ml-room .near svg { width: 8px; height: 13px; flex: none; }

.ml-room .rm-panel { position: relative; z-index: 8; flex: 0 0 auto; padding: 16px calc(var(--safe-r) + 16px) 10px calc(var(--safe-l) + 16px);
  background: linear-gradient(180deg, var(--bottle-2), var(--bottle) 60%, #082018); display: flex; flex-direction: column; gap: 6px; }
.ml-room .rm-panel::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 9px; transition: opacity .3s ease;
  background: linear-gradient(180deg, var(--red) 0 3px, #0000 3px 4px, #f58a2a 4px 6px, #0000 6px 7px, var(--pop) 7px 9px); }
.ml-room .rm-panel.open::before { opacity: 0; }
.ml-room .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 30px; }
.ml-room .how { margin: 0; min-width: 0; font-size: 13px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: var(--pop); line-height: 1.2; overflow-wrap: anywhere; }
.ml-room .status { margin: 0; padding: 7px 12px; border-radius: 10px; background: rgba(246,235,208,.12); border-left: 4px solid var(--pop); font-size: 15px; line-height: 1.25; font-weight: 700; color: var(--cream); }
.ml-room .status[hidden], .ml-room .tickets[hidden] { display: none; }
.ml-room .more { position: absolute; left: 0; right: 0; bottom: 100%; padding: 20px calc(var(--safe-r) + 18px) 12px calc(var(--safe-l) + 18px); display: flex; flex-direction: column;
  background: var(--bottle-2); opacity: 0; visibility: hidden; transform: translateY(30px); transition: opacity .3s ease, transform .35s cubic-bezier(.2,.8,.2,1), visibility 0s linear .35s; }
.ml-room .more::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 9px;
  background: linear-gradient(180deg, var(--red) 0 3px, #0000 3px 4px, #f58a2a 4px 6px, #0000 6px 7px, var(--pop) 7px 9px); }
.ml-room .rm-panel.open .more { opacity: 1; visibility: visible; transform: none; transition-delay: 0s; }
.ml-room .rm-close { position: absolute; z-index: 2; top: 14px; right: calc(var(--safe-r) + 8px); width: 44px; height: 44px; padding: 0; border: 0; border-radius: 22px; background: none; color: var(--cream-dim); opacity: .8; cursor: pointer; display: flex; align-items: center; justify-content: center; touch-action: manipulation; }
.ml-room .rm-close svg { width: 19px; height: 19px; }
.ml-room .rm-close:active { transform: scale(.92); opacity: 1; }
.ml-room .name { padding-right: 46px; margin: 0; font-weight: 900; font-size: clamp(34px, 10vw, 60px); line-height: 1.05; letter-spacing: -.012em; color: var(--cream); text-shadow: 0 3px 0 rgba(0,0,0,.28); }
.ml-room .desc { margin: 6px 0 0; font-size: clamp(16px, 4.4vw, 24px); line-height: 1.3; font-weight: 600; color: #e9dcbb; }
.ml-room .play { margin-top: 12px; height: 54px; border: 0; border-radius: 27px; background: var(--acc, var(--pop)); color: var(--on, #10281f); font-weight: 900; font-size: 20px; letter-spacing: .03em; cursor: pointer;
  box-shadow: 0 0 0 3px rgba(255,246,220,.85), 0 8px 18px rgba(0,0,0,.4); display: inline-flex; align-items: center; justify-content: center; gap: 10px; padding: 0 24px; }
.ml-room .play svg { width: 22px; height: 22px; flex: none; }
.ml-room .play:active { transform: scale(.98); }
.ml-room .tickets { display: inline-flex; align-items: center; gap: 7px; padding: 4px 11px 4px 8px; border-radius: 8px; background: var(--pop); color: #3b1d03; font-weight: 900; font-size: 16px; line-height: 1; letter-spacing: .02em; flex: none;
  -webkit-mask: radial-gradient(circle 6px at 0 50%, #0000 98%, #000), radial-gradient(circle 6px at 100% 50%, #0000 98%, #000); -webkit-mask-composite: source-in; mask-composite: intersect; }
.ml-room .tickets small { font-size: 10px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; opacity: .85; }
.ml-room .tickets svg { width: 16px; height: 16px; }

@media (min-width: 640px) {
  .ml-room .rm-panel { padding: 20px 40px 14px; gap: 8px; } .ml-room .more { padding: 26px 40px 16px; }
  .ml-room .rm-close { top: 20px; right: 26px; }
  .ml-room .top { padding: calc(var(--safe-t) + 16px) 28px 0 22px; }
  .ml-room .wordmark { font-size: 44px; } .ml-room .rm-tagline { font-size: 13px; }
  .ml-room .stripes i { height: 4px; } .ml-room .stripes { gap: 3px; margin: 7px 0 9px auto; }
  .ml-room .back { height: 50px; font-size: 18px; border-radius: 25px; }
  .ml-room .tag, .ml-room .tag .face { min-height: 48px; } .ml-room .tag .face { font-size: 18px; padding: 4px 18px; border-radius: 17px; }
  .ml-room .tag[aria-pressed="true"] .face { font-size: 20px; }
  .ml-room .tag .rm-stamp { font-size: 12px; }
  .ml-room .how { font-size: 16px; } .ml-room .status { font-size: 18px; }
  .ml-room .name { font-size: clamp(52px, 8vw, 84px); } .ml-room .desc { font-size: 26px; }
  .ml-room .play { height: 64px; font-size: 24px; border-radius: 32px; align-self: flex-start; min-width: 340px; }
  .ml-room .tickets { font-size: 24px; } .ml-room .tickets small { font-size: 12px; }
  .ml-room .near { min-height: 48px; } .ml-room .near.prev { left: 16px; } .ml-room .near.next { right: 16px; }
  .ml-room .near .face { min-height: 40px; font-size: 17px; padding: 4px 15px; border-radius: 17px; gap: 7px; } .ml-room .near svg { width: 10px; height: 16px; }
  .ml-room .hint { font-size: 18px; }
}
@media (prefers-reduced-motion: reduce) {
  .ml-room *, .ml-room *::before, .ml-room *::after { animation: none !important; transition-duration: 0s !important; transition-delay: 0s !important; }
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
      <p class="rm-tagline">A games room for two iPads</p>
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
let PAINTED = null;
function painted() {
  if (!PAINTED) PAINTED = { floor: paintFloor(), rug: paintRug(), wall: paintWall() };
  return PAINTED;
}

function luma(hex) { const n = parseInt(hex.slice(1), 16); const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); }

function hexFloor(A, rep, down) {
  const C = A * 2 / Math.sqrt(3), position = [0, 0, 0], uv = [0.5, 0.5], index = [];
  for (let k = 0; k <= 6; k++) { const a = (k * 60 + 30) * DEG, x = C * Math.sin(a), z = C * Math.cos(a); position.push(x, 0, z); uv.push(x / rep + 0.5, z / rep + 0.5); }
  for (let k = 0; k < 6; k++) index.push(...(down ? [0, k + 2, k + 1] : [0, k + 1, k + 2]));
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

// A quiet round wool rug: an oatmeal field, a moss border, two pinstripes. Nothing loud.
function paintRug() {
  const N = 1024, c = canvas2d(N, N), x = c.getContext('2d');
  const R = rng(5), h = N / 2;
  const FIELD = '#d3c6a5', FIELD_2 = '#c8ba97', MOSS = '#3f5a4c', LINE = '#ece2c8';
  const disc = (rad, col) => { x.fillStyle = col; x.beginPath(); x.arc(h, h, h * rad, 0, 7); x.fill(); };
  x.fillStyle = MOSS; x.fillRect(0, 0, N, N);                 // the border runs out to the edge
  disc(0.885, LINE); disc(0.868, FIELD);
  disc(0.775, MOSS); disc(0.763, FIELD);                      // a pinstripe inside the border
  disc(0.36, MOSS); disc(0.35, FIELD_2);                      // and a plain medallion, one tone down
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
    rugedge: { color: [0.2, 0.29, 0.24], rough: 1, shadow: false },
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
};
const LIGHT = {
  key: { dir: [-0.28, 0.92, 0.28], color: [2.3, 1.55, 0.82] },
  rim: { dir: [0.5, 0.35, -0.7], color: [1.3, 0.78, 0.38] },
  sky: [0.3, 0.27, 0.3], ground: [0.3, 0.19, 0.12],
  env: 'warm', envGain: 1.0, shadow: 0.55, soft: 0.07,
};
const FOV = 38;
const A = 2.85;
const RING = 1.72;
const WH = 1.1;                       // the walls' height
const KERB = 0.12;                    // what is left of a wall that has dropped, as a share of its height
const RUG = 1.3;                      // the rug's radius
const SC = { shuffleboard: 0.7, darts: 1.15, bowling: 0.6, cornhole: 0.95, alley: 0.44, hoops: 0.85 };
const ANG = { shuffleboard: 0, cornhole: 60, bowling: 120, darts: 180, hoops: 240, alley: 300 };
const angOf = (id) => ANG[id] * DEG;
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
  const wallAmt = [0, 0, 0, 0, 0, 0, 0], wallGoal = [0, 0, 0, 0, 0, 0, 0];      // 0 a wall stands, 1 it has dropped to a kerb; the seventh is the board behind the darts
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
      b.setAttribute('aria-label', g.ok ? g.name : g.name + ', ' + (g.stamp || 'not available'));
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
    const C = A * 2 / Math.sqrt(3), L = C;
    b.put('floor', b.xf(hexFloor(A, 2.4), T(0, 0.001, 0)));
    b.put('rug', b.xf(discGeometry(RUG), T(0, 0.0125, 0)));
    b.put('rugedge', b.xf(cylinderGeometry(RUG + 0.012, 0.012, 72), UP));
    for (let k = 0; k < 6; k++) {
      const phi = k * 60 * DEG, dx = Math.sin(phi), dz = Math.cos(phi);
      b.node = 'wall' + k;                         // the wall itself: the pose squashes it to a kerb
      b.box('slab', L + 0.18, WH, 0.14, dx * (A + 0.07), WH / 2, dz * (A + 0.07), phi);
      const g = b.tp(L, WH, L / 2.0, 1);
      for (let i = 1; i < g.uv.length; i += 2) g.uv[i] = 0.59 + g.uv[i] * 0.41;
      b.put('wall', b.xf(g, T(dx * (A - 0.003), WH / 2, dz * (A - 0.003)), mat4.rotateY(phi + Math.PI)));
      b.node = 'cap' + k;                          // its rail rides down with it
      b.box('wood', L + 0.26, 0.05, 0.24, dx * (A + 0.06), WH + 0.025, dz * (A + 0.06), phi);
      b.node = null;
      b.box('wood', L, 0.12, 0.03, dx * (A - 0.015), 0.06, dz * (A - 0.015), phi);
      const pc = (k * 60 + 30) * DEG;
      b.node = 'lamp' + k;                         // the lamp in the corner between wall k and wall k + 1
      b.lamp(Math.sin(pc) * (C - 0.28), Math.cos(pc) * (C - 0.28), 1.75);
      b.node = null;
    }
    const mats = baseMaterials();
    {
      const th = angOf('darts');
      const out = [Math.sin(th), Math.cos(th)];
      const px = out[0] * (RING + 0.6), pz = out[1] * (RING + 0.6);
      b.node = 'dpanel';                           // the board behind the darts drops when the camera is behind it; its frame stays
      b.box('dpanel', 1.5, 2.0, 0.07, px, 1.0, pz, th);
      b.node = null;
      for (const sd of [-1, 1]) b.box('wood', 0.07, 2.0, 0.1, px + Math.cos(th) * 0.785 * sd, 1.0, pz - Math.sin(th) * 0.785 * sd, th);
      b.box('wood', 1.64, 0.05, 0.16, px, 2.025, pz, th);
      b.box('wood', 1.15, 0.04, 0.46, px, 0.02, pz, th);
    }
    mats.dpanel = { color: [0.05, 0.22, 0.16], rough: 0.65, coat: 0.2, shadow: false };
    return {
      id: 'room', materials: mats, parts: b.parts(), loop: 1, rest: 0, live: true,
      pose(t, out) {
        for (let k = 0; k < 6; k++) {
          const sy = 1 - wallAmt[k] * (1 - KERB);
          out.node('wall' + k)[5] = sy;
          out.node('cap' + k)[13] = -(1 - sy) * WH;
          out.node('lamp' + k)[5] = 1 - Math.min(wallAmt[k], wallAmt[(k + 1) % 6]);      // at nothing the kit leaves it out
        }
        out.node('dpanel')[5] = 1 - wallAmt[6] * 0.95;
      },
      frames: { whole: { target: [0, 1, 0], radius: 6, yaw: 0, pitch: 0.7 }, play: { target: [0, 1, 0], radius: 6, yaw: 0, pitch: 0.7 } },
    };
  }

  // A wall the camera is outside of hides a strip of floor behind it; once that strip is wide enough to
  // reach the games (or a game is in focus) the wall drops.
  function aimWalls(eye) {
    let moving = false;
    for (let k = 0; k < 6; k++) {
      const phi = k * 60 * DEG, out = eye[0] * Math.sin(phi) + eye[2] * Math.cos(phi) - A;
      let a = 0;
      if (out > 0) {
        if (focusedId || eye[1] <= WH + 0.05) a = 1;
        else a = clamp((WH * out / (eye[1] - WH) - 0.72) / 0.26, 0, 1);
      }
      wallGoal[k] = a;
    }
    const th = angOf('darts');
    wallGoal[6] = eye[0] * Math.sin(th) + eye[2] * Math.cos(th) > RING + 0.6 ? 1 : 0;
    for (let k = 0; k < 7; k++) if (Math.abs(wallGoal[k] - wallAmt[k]) > 0.001) moving = true;
    return moving;
  }
  function settleWalls() { for (let k = 0; k < 7; k++) wallAmt[k] = wallGoal[k]; }

  function place() {
    for (const id of IDS) {
      const th = angOf(id), s = SC[id];
      const m = minis.ready(id) ? minis.model(id) : null;
      const Bd = m ? m.bounds : DEFAULT_BOUNDS[id];
      const yaw = th + Math.PI;
      const cx = (Bd.min[0] + Bd.max[0]) / 2 * s, cz = (Bd.min[2] + Bd.max[2]) / 2 * s;
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      const ox = c * cx + sn * cz, oz = -sn * cx + c * cz;
      let px = Math.sin(th) * RING, pz = Math.cos(th) * RING;
      let y = 0;
      if (id === 'darts') { px = Math.sin(th) * (RING + 0.3); pz = Math.cos(th) * (RING + 0.3); y = 1.22 - ((Bd.min[1] + Bd.max[1]) / 2) * s; }
      items[id] = { pos: [px - ox, y, pz - oz], yaw, scale: s, bounds: Bd, th, ring: [Math.sin(th) * RING, Math.cos(th) * RING], radius: m ? m.frames.whole.radius : 1 };
    }
  }
  function worldOf(id, l) {
    const it = items[id], c = Math.cos(it.yaw), s = Math.sin(it.yaw), k = it.scale;
    return [it.pos[0] + c * l[0] * k + s * l[2] * k, it.pos[1] + l[1] * k, it.pos[2] - s * l[0] * k + c * l[2] * k];
  }

  // ---- the camera: it orbits a point; k scales the distance
  const ROOM_SHOT = () => ({ tx: 0, ty: 0.3, tz: 0, r: roomSize.w < 640 ? 2.55 : 3.0, pitch: 52 });
  const cam = { yaw: 30, pitch: 52, tx: 0, ty: 0.3, tz: 0, r: 3.0, k: 1 };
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
    const rr = Math.max(0.7, it.radius * it.scale * 0.9);
    const shift = 0.08 * distFor(rr, roomSize.w / Math.max(1, roomSize.h));      // the Play panel covers the foot of the picture
    return { tx: c[0], ty: c[1] - shift, tz: c[2], r: rr, pitch: 34, k: 1, yaw: it.th * 180 / Math.PI + 180 + 26 };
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
      for (let k = 0; k < 7; k++) {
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
      const wp = id === 'darts' ? [it.ring[0], 1.22 + 0.75, it.ring[1]] : worldOf(id, [0, it.bounds.max[1] + 0.04, (it.bounds.min[2] + it.bounds.max[2]) / 2]);
      const p = stage.project(wp);
      const behind = (wp[0] - camNow.eye[0]) * f[0] + (wp[1] - camNow.eye[1]) * f[1] + (wp[2] - camNow.eye[2]) * f[2] <= 0.1;
      const w = t.offsetWidth || 90, h = t.offsetHeight || 44;
      const on = !behind && p.x > -w / 2 && p.x < W + w / 2 && p.y > top - 60 && p.y < Hh + 60 && (!chosen || id === chosen);
      list.push({ id, t, w, h, x: clamp(p.x, w / 2 + 4, W - w / 2 - 4), y: p.y - h / 2 - 14, on });
    }
    const vis = list.filter((r) => r.on).sort((a, b) => a.x - b.x);
    for (const r of vis) r.y = clamp(r.y, top + r.h / 2, bottom - r.h / 2);
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
        const a = vis[i], b = vis[j];
        if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 4 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 2) {
          const up = a.y < b.y ? a : b, dn = up === a ? b : a;
          up.y = dn.y - (dn.h + up.h) / 2 - 2;
          if (up.y < top + up.h / 2) { up.y = top + up.h / 2; dn.y = up.y + (dn.h + up.h) / 2 + 2; }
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

  function measure() { const r = view.getBoundingClientRect(); roomSize.w = r.width; roomSize.h = r.height; }

  // ---- input
  function bindInput() {
    const off = gestures(canvas, {
      down() { anim = null; yawV = pitchV = 0; },
      cancelTap() {},
      dragStart() { hideHint(); view.classList.add('dragging'); },
      drag(dx, dy, dt) {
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

  async function boot() {
    measure();
    try { await minis.load(); } catch (e) { console.warn('room: load', e); }
    if (disposed) return;
    place();
    measure();
    Object.assign(cam, ROOM_SHOT(), { yaw: 30, k: 1 });
    if (!reduced()) Object.assign(cam, { k: 1.18, pitch: 56, yaw: 6 });
    camNow.eye = [0, 8, 10]; camNow.target = [0, 0.3, 0];
    makeStage();
    if (!reduced()) { anim = { from: { yaw: cam.yaw, pitch: cam.pitch, tx: 0, ty: 0.3, tz: 0, r: cam.r, k: cam.k }, to: Object.assign(ROOM_SHOT(), { yaw: 30, k: 1 }), t0: performance.now() + 200, dur: 2200 }; startTick(); }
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
      state = s;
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
    get focused() { return chosen; },
    get stage() { return stage; },
    get cam() { return cam; },
    get walls() { return wallAmt.slice(); },
    get near() { return { prev: nearId.prev, next: nearId.next }; },
  };
}
