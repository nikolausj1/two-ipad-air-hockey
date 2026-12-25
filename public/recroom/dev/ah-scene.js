// A still (or slowly ticking) picture of Air Hockey in one scene, drawn by the real view
// (games/airhockey/core/view.js) with a real sim snapshot that this page then poses. No runner, no
// touch, and no requestAnimationFrame: frames come from a timer, so the page draws in a background
// tab and a screenshot of it is always current. For judging a scene's look.
//
// URL options (all optional):
//   scene=arcade|retro|cosmic|none   the scene (none: the view's own picture). Default arcade.
//   role=solo|host|guest             one screen with the whole table, or one iPad of two. Default solo.
//   players=bot|pass                 solo only. Default bot.
//   mode=classic|bumpers|bombs|glitch|battle|twinpuck|movinggoals|blackout|shrinking|turbo|random
//   twist=<id>                       with mode=random
//   ph=ready|countdown|play|goal|over   the phase shown. Default play.
//   puck=x,y        the puck, as fractions of the table's width and full length (0,0 is the guest's
//                   left corner, y 1 is the host's goal line). Default 0.42,0.62.
//   vel=vx,vy       the puck's speed in world px a second (a trail needs anim=1). Default 0,0.
//   host=x,y  guest=x,y   the mallets, same fractions. Defaults 0.5,0.9 and 0.55,0.1.
//   sc=a,b          the score. Default 3,2.     target=5|7|11
//   gap=<px>        seam gap in world px on two iPads. Default 83.
//   anim=1          tick the picture 30 times a second (moving puck along vel, bouncing off the rails).
//   goal=host|guest with anim=1: fire a goal event for that side's goal every 4 s (flash, lights).
//   t=<ms>          a fixed clock for the frame (stills of animated layers).
//   mallet=0..4    one mallet style on every table (0: the scenes' own sprites). Default: each table's own.
//   motion=<k>      Cosmic: how much the sky moves (COSMIC_MOTION; 0 still, 1 as shipped, 2 double).
//   quiet=1         hide the note in the corner.
// Console: __scene.view, __scene.snap, __scene.draw(), __scene.ms (the last frame's draw time).
//   __scene.paused = true holds the last frame, so a moving puck and its trail can be photographed.

import { createSim } from '../games/airhockey/core/sim.js';
import { createView } from '../games/airhockey/core/view.js';
import { skinFor, LOOK_IDS, setMalletStyle } from '../games/airhockey/scenes/index.js';
import { setCosmicMotion } from '../games/airhockey/scenes/cosmic.js';

const qs = new URLSearchParams(location.search);
const pair = (name, dx, dy) => {
  const a = (qs.get(name) || '').split(',').map(Number);
  return [Number.isFinite(a[0]) && qs.has(name) ? a[0] : dx, Number.isFinite(a[1]) ? a[1] : dy];
};
const role = ['host', 'guest'].includes(qs.get('role')) ? qs.get('role') : 'solo';
const players = role === 'solo' ? (qs.get('players') === 'pass' ? 'pass' : 'bot') : 'duo';
const sceneId = qs.get('scene') || 'arcade';
const mode = qs.get('mode') || 'classic';
const ph = qs.get('ph') || 'play';
if (qs.get('quiet') === '1') document.body.classList.add('quiet');

// The standalone's buildCfg (games/airhockey/play.js), same formulas.
function buildCfg() {
  const iw = window.innerWidth;
  const ih = window.innerHeight;
  let W, H, G, base;
  if (players === 'duo') {
    W = Math.round(iw);
    H = Math.round(ih);
    G = qs.has('gap') ? Math.max(0, Number(qs.get('gap')) || 0) : 83;
    base = Math.min(W, H);
  } else {
    G = 0;
    H = Math.round((ih - G) / 2);
    W = Math.round(ih >= iw ? Math.min(iw, ih * 0.6) : ih * 0.62);
    base = W;
  }
  const cfg = {
    W, H, G,
    puckR: Math.round(base * 0.035),
    malletR: Math.round(base * 0.055),
    goalW: Math.round(W * 0.36),
    target: [5, 7, 11].includes(Number(qs.get('target'))) ? Number(qs.get('target')) : 7,
    mode,
    comeback: true,
    players,
    botLevel: 'medium',
  };
  if (mode === 'random' && qs.get('twist')) cfg.twist = qs.get('twist');
  return cfg;
}

if (qs.has('mallet')) setMalletStyle(Number(qs.get('mallet')));

if (qs.has('motion')) setCosmicMotion(Number(qs.get('motion')));

const canvas = document.getElementById('rink');
const note = document.getElementById('note');
const cfg = buildCfg();
const bottom = 2 * cfg.H + cfg.G;
const sim = createSim(cfg, {});
const skin = sceneId === 'none' ? null : skinFor(LOOK_IDS.indexOf(sceneId));
const t0 = performance.now();
const view = createView(canvas, role, cfg, skin);
const buildMs = performance.now() - t0;

const snap = sim.snapshot();
const P = pair('puck', 0.42, 0.62);
const V = pair('vel', 0, 0);
const MH = pair('host', 0.5, 0.9);
const MG = pair('guest', 0.55, 0.1);
const SC = pair('sc', 3, 2);
snap.p = [P[0] * cfg.W, P[1] * bottom, V[0], V[1]];
snap.m = [MH[0] * cfg.W, MH[1] * bottom, MG[0] * cfg.W, MG[1] * bottom];
snap.sc = [SC[0], SC[1]];
snap.ph = ph;
snap.rd = ph === 'ready' ? [0, 0] : [1, 1];
snap.tm = ph === 'countdown' ? 2.4 : snap.tm;
if (ph === 'goal') snap.lg = 'host';
if (ph === 'over') snap.wn = 'host';
snap.ev = null;

const fixedT = qs.has('t') ? Number(qs.get('t')) : null;
const anim = qs.get('anim') === '1';
const goalSide = ['host', 'guest'].includes(qs.get('goal')) ? qs.get('goal') : null;
let last = performance.now();
let lastGoal = -1e9;
let frames = 0;
const scene = { view, snap, cfg, sim, skin, ms: 0, buildMs, draw, paused: false, setMallet: setMalletStyle };
window.__scene = scene;

function draw() {
  if (scene.paused) return; // __scene.paused = true holds the last frame (for a screenshot of a moving puck)
  const now = fixedT == null ? performance.now() : fixedT + frames * (anim ? 33 : 0);
  let s = snap;
  if (anim) {
    const dt = Math.min(0.05, (performance.now() - last) / 1000);
    last = performance.now();
    const p = snap.p;
    p[0] += p[2] * dt;
    p[1] += p[3] * dt;
    const r = cfg.puckR;
    if (p[0] < r) { p[0] = r; p[2] = Math.abs(p[2]); }
    if (p[0] > cfg.W - r) { p[0] = cfg.W - r; p[2] = -Math.abs(p[2]); }
    if (p[1] < r) { p[1] = r; p[3] = Math.abs(p[3]); }
    if (p[1] > bottom - r) { p[1] = bottom - r; p[3] = -Math.abs(p[3]); }
    // The view treats a snapshot with the same p and m arrays as one it has seen: hand it a copy.
    s = { ...snap, p: p.slice(), m: snap.m.slice(), ev: null };
    if (goalSide && now - lastGoal > 4000) {
      lastGoal = now;
      s.ev = [{ k: 'goal', by: goalSide === 'host' ? 'guest' : 'host', side: goalSide, x: cfg.W / 2, y: goalSide === 'host' ? bottom : 0 }];
    }
  }
  const a = performance.now();
  scene.view.render(s, 0, now, null, null); // scene.view, so a view swapped in from the console draws
  scene.ms = performance.now() - a;
  frames++;
  note.textContent = `${sceneId} ${role} ${mode} ${ph}  build ${buildMs.toFixed(0)} ms  frame ${scene.ms.toFixed(1)} ms` + (window.__errors.length ? `\n${window.__errors[0]}` : '');
}

draw();
// A second frame a moment later: fonts and anything a skin bakes late are in by then.
setTimeout(draw, 250);
if (anim) setInterval(draw, 33);
else setInterval(draw, 1000);
addEventListener('resize', () => setTimeout(draw, 50));
