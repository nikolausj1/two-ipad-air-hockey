// A still (or a pretend rally) of Ping Pong in one scene, drawn by the real view (games/tabletennis/view.js)
// from a state this page makes up. No game, no physics. Frames come from a timer, not
// requestAnimationFrame, so the page draws in a background tab. For judging a scene's look.
//
// URL options (all optional):
//   scene=arcade|retro|cosmic   view=0|1 (Above, Behind)   role=solo|host|guest   pov=host|guest (solo)
//   ball=x,y,z       world metres. Default 0.18,0.7,0.16
//   host=x,y[,z]  guest=x,y[,z]    the paddles. Defaults 0.25,1.5 and -0.2,-1.5, at the ball's height or 0.15
//   sc=a,b           the score (host, guest). Default 7,5     server=host|guest
//   vel=vx,vy,vz     the ball's speed, for its blur           stroke=vx,vy: the host paddle's speed
//   gap=<px>         the seam, CSS px (two devices). Default 83
//   floor=near|both  one device, Above: the floor behind the near end line only (against the computer), or both
//   spin=wx,wy,wz    the ball's spin, rad/s, world axes (host's topspin is +wx). Without anim the ball stands still,
//                    smeared; move __tt.state.t on to turn it. With anim=1 every stroke carries it
//   tail=1           the ball has flown in along vel, so Cosmic's tail is behind it
//   fx=hit|smash|bounce|net|point|win    Cosmic: one effect, stopped at=<ms> after it (hit 90, smash 140, bounce 110,
//                    net 170, point 260, win 620); fx=...&loop=1 plays it again and again
//   sky=<seconds>    Cosmic: the sky's clock held there, for a still      motion=<number>  how strongly it moves
//                    (scene-cosmic.js COSMIC_MOTION; 0 still, 2 double)
//   anim=1           a pretend rally: the ball flies plain arcs, the paddles go and meet it
//   touch=1          the pointer moves the paddle of the pov (or of the half it is on), through view.toWorld
//   quiet=1          no note in the corner
// Console: __tt.view, __tt.state, __tt.draw(), __tt.cost(n) (milliseconds of GPU and CPU a frame, by drawing n
//   frames and waiting for the last), __tt.check() (toWorld against toScreen), __tt.pause.

import { createView } from '../games/tabletennis/view.js';
import { COURT } from '../games/tabletennis/court.js';

const qs = new URLSearchParams(location.search);
const nums = (k, d) => (qs.has(k) ? qs.get(k).split(',').map(Number).map((v, i) => (Number.isFinite(v) ? v : d[i])) : d);
const role = ['host', 'guest'].includes(qs.get('role')) ? qs.get('role') : 'solo';
const pov = role !== 'solo' ? role : qs.get('pov') === 'guest' ? 'guest' : 'host';
const names = ['arcade', 'retro', 'cosmic'];
const look = Math.max(0, names.indexOf(qs.get('scene') || 'arcade'));
const anim = qs.get('anim') === '1';
if (qs.get('quiet') === '1') document.body.classList.add('quiet');

const B = nums('ball', [0.18, 0.7, 0.16]), V = nums('vel', [0, 0, 0]), HP = nums('host', [0.25, 1.5]), GP = nums('guest', [-0.2, -1.5]), ST = nums('stroke', [0, 0]), W = nums('spin', [0, 0, 0]), SC = nums('sc', [7, 5]);
const state = {
  t: 0, phase: 'rally', score: [SC[0], SC[1]], target: 11, server: qs.get('server') === 'guest' ? 'guest' : 'host',
  ball: { x: B[0], y: B[1], z: B[2] ?? 0.16, vx: V[0], vy: V[1], vz: V[2] || 0, wx: W[0], wy: W[1], wz: W[2], live: anim || qs.has('vel') || qs.has('spin') },
  last: 'guest', need: 'host', bounces: 0, n: 1, rally: 1, point: null, winner: null,
  paddles: { host: { x: HP[0], y: HP[1], z: HP[2] ?? 0.15, vx: ST[0], vy: ST[1] }, guest: { x: GP[0], y: GP[1], z: GP[2] ?? 0.15, vx: 0, vy: 0 } },
};

const tMake = performance.now();
const stage = document.getElementById('stage'), note = document.getElementById('note');
const view = createView(stage, { role, pov, view: qs.get('view') === '1' ? 1 : 0, look, floor: qs.get('floor') === 'near' ? 'near' : 'both', gapPx: qs.has('gap') ? Number(qs.get('gap')) || 0 : role === 'solo' ? 0 : 83 });

const makeMs = performance.now() - tMake;
if (qs.has('sky')) view.setSky({ at: Number(qs.get('sky')) || 0 });
if (qs.has('motion')) view.setSky({ motion: Number(qs.get('motion')) || 0 });

// The pretend rally: strike at one end, one bounce on the other half, up to the other paddle.
let leg = null, seed = 5;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
function newLeg(from) {
  const b = state.ball, e = from === 'host' ? 1 : -1;
  const land = { x: (rnd() - 0.5) * 1.1, y: -e * (0.65 + rnd() * 0.5) };
  const end = { x: land.x * 1.35, y: -e * 1.62 };
  leg = { from, a: { x: b.x, y: b.y, z: b.z }, land, end, t: 0, T1: 0.46, T2: 0.3 };
}
const G = 9.8;
function rally(dt) {
  const b = state.ball, p = state.paddles;
  if (!leg) { b.x = p.host.x; b.y = 1.55; b.z = 0.2; newLeg('host'); }
  const l = leg; l.t += dt;
  const e = l.from === 'host' ? 1 : -1;
  const to = l.from === 'host' ? 'guest' : 'host';
  if (l.t < l.T1) {
    const vz = (0.02 - l.a.z + 0.5 * G * l.T1 * l.T1) / l.T1;
    b.x = l.a.x + ((l.land.x - l.a.x) * l.t) / l.T1; b.y = l.a.y + ((l.land.y - l.a.y) * l.t) / l.T1; b.z = l.a.z + vz * l.t - 0.5 * G * l.t * l.t;
    b.vx = (l.land.x - l.a.x) / l.T1; b.vy = (l.land.y - l.a.y) / l.T1; b.vz = vz - G * l.t;
  } else {
    if (!l.hit) { l.hit = true; view.event({ k: 'bounce', half: to, x: l.land.x, y: l.land.y, speed: 5 }); }
    const u = l.t - l.T1, vz = 2.2;
    b.x = l.land.x + ((l.end.x - l.land.x) * u) / l.T2; b.y = l.land.y + ((l.end.y - l.land.y) * u) / l.T2; b.z = 0.02 + vz * u - 0.5 * G * u * u;
    b.vx = (l.end.x - l.land.x) / l.T2; b.vy = (l.end.y - l.land.y) / l.T2; b.vz = vz - G * u;
    if (u >= l.T2) newLeg(to);
  }
  if (qs.has('spin')) { b.wx = e * W[0]; b.wy = e * W[1]; b.wz = e * W[2]; } else { b.wx = e * 60; b.wy = 0; b.wz = 12; }
  for (const s of ['host', 'guest']) {
    const q = p[s], me = s === 'host' ? 1 : -1, coming = l.from !== s;
    const tx = coming ? l.end.x : 0.1 * me, ty = coming ? l.end.y + me * 0.1 * Math.max(0, 1 - Math.abs(l.t - l.T1 - l.T2) * 6) : me * 1.6;
    const k = 1 - Math.exp(-dt * 11), ox = q.x, oy = q.y;
    q.x += (tx - q.x) * k; q.y += (ty - q.y) * k; q.vx = (q.x - ox) / Math.max(dt, 1e-3); q.vy = (q.y - oy) / Math.max(dt, 1e-3);
    q.z += ((coming && l.t > l.T1 ? Math.max(0.05, b.z) : 0.15) - q.z) * k;
  }
}

let last = performance.now(), ms = 0;
function draw() {
  if (tt.pause) return;
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (anim) { state.t += dt; rally(dt); }
  const a = performance.now();
  const drew = view.draw(state, now);
  if (performance.now() - a > 30) tt.slow.push([Math.round(a), Math.round(performance.now() - a)]);
  if (drew) ms = performance.now() - a;
  note.textContent = `${names[look]} ${role} ${pov} ready ${view.ready} settled ${view.settled} bake ${view.stats.bakeMs.toFixed(0)} ms  frames ${view.stats.frames} skipped ${view.stats.skipped}  cpu ${ms.toFixed(2)} ms` + (window.__errors.length ? `\n${window.__errors[0]}` : '');
}
const tt = { view, state, draw, pause: false, COURT, makeMs, slow: [] }; // slow: [when, how long] of every draw over 30 ms
window.__tt = tt;
const AT = { hit: 90, smash: 140, bounce: 110, net: 170, point: 260, win: 620 };
/** The events the game would send for one effect at `now`. */
tt.fire = (name, now = performance.now()) => {
  const b = state.ball, v = Math.hypot(b.vx, b.vy, b.vz), to = qs.get('to') === 'guest' ? 'guest' : 'host';
  const ev = { hit: { k: 'hit', side: b.vy < 0 ? 'host' : 'guest', n: 3, ball: { ...b }, speed: v || 5.5 }, smash: { k: 'hit', side: b.vy < 0 ? 'host' : 'guest', n: 4, ball: { ...b }, speed: Math.max(9, v) },
    bounce: { k: 'bounce', half: b.y > 0 ? 'host' : 'guest', x: b.x, y: b.y, speed: 2.5 }, net: { k: 'net', x: b.x, z: 0.15, speed: 5, over: true },
    point: { k: 'point', to, why: 'miss', score: state.score, n: 1 }, win: { k: 'point', to, why: 'miss', score: state.score, n: 1 } }[name];
  if (ev) view.event(ev, now);
  if (name === 'win') view.event({ k: 'over', winner: to, score: state.score }, now);
};
/** Fly the ball in along its speed for n frames, ending where it stands now. */
tt.flyIn = (now = performance.now(), n = 18) => {
  const b = state.ball, x = b.x, y = b.y, z = b.z, live = b.live;
  for (let i = n; i >= 0; i--) { const q = i / 60; b.live = true; b.x = x - b.vx * q; b.y = y - b.vy * q; b.z = z - b.vz * q - 4.9 * q * q; if (i < n) state.t += 1 / 60; view.draw(state, now - i * 16.7); }
  b.live = live;
};
if (qs.has('fx') || qs.has('tail')) {
  const go = () => {
    if (!view.settled) { setTimeout(go, 50); return; }
    const name = qs.get('fx');
    if (qs.get('loop') === '1') { tt.fire(name); setTimeout(go, 2600); return; }
    tt.pause = true; const now = performance.now();
    if (qs.has('tail')) tt.flyIn(now);
    if (name) { tt.fire(name, now); view.draw(state, now + 1); view.draw(state, now + (Number(qs.get('at')) || AT[name] || 100)); }
    tt.posed = true;
  };
  go();
}
/** Milliseconds a frame: n frames, each with something moved, then a one-pixel read that waits for the GPU. */
tt.cost = (n = 200) => {
  tt.pause = true;
  const gl = view.canvas.getContext('webgl2'), px = new Uint8Array(4), wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const x = state.ball.x; wait();
  const t = performance.now();
  let cpu = 0;
  for (let i = 0; i < n; i++) { state.ball.x = x + 0.0002 * (i % 7 + 1); const a = performance.now(); view.draw(state, t + i * 16); cpu += performance.now() - a; }
  wait();
  const all = (performance.now() - t) / n;
  state.ball.x = x; tt.pause = false;
  return { perFrame: +all.toFixed(3), cpu: +(cpu / n).toFixed(3) };
};
/** The largest error, CSS px, of a round trip screen to world to screen on the paddle plane. */
tt.check = () => {
  let worst = 0; const z = view.layout.view ? 0.15 : 0;
  for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
    const px = (innerWidth * i) / 10, py = (innerHeight * j) / 10, w = view.toWorld(px, py), e = pov === 'host' ? 1 : -1;
    if (view.layout.view && (Math.abs(w.x) >= COURT.REACH_X || w.y * e >= COURT.REACH_FAR || w.y * e <= COURT.REACH_NEAR)) continue;
    const s = view.toScreen(w.x, w.y, z); worst = Math.max(worst, Math.hypot(s.x - px, s.y - py));
  }
  return worst;
};
if (qs.get('touch') === '1') {
  addEventListener('pointermove', (e) => {
    const w = view.toWorld(e.clientX, e.clientY); if (!w) return;
    const q = state.paddles[role === 'solo' && view.layout.view === 0 ? (w.y > 0 ? 'host' : 'guest') : pov];
    q.x = w.x; q.y = w.y;
  });
}
draw();
setInterval(draw, 16);
addEventListener('resize', () => view.resize());
