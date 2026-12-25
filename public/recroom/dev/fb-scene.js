// A still (or a pretend match) of Foosball in one scene, drawn by the real view (games/foosball/view.js) from a state
// this page makes up. No game, no physics. Frames come from a timer, not requestAnimationFrame, so the page draws in
// a background tab. For judging a scene's look.
//
// URL options (all optional):
//   scene=arcade|retro|cosmic   view=0|1 (Above, Behind)   role=solo|host|guest   pov=host|guest (solo)
//   pads=near|both|none         ball=x,y (world metres; ball=none: no ball)       vel=vx,vy   its speed, for its blur
//   rods=s,a;s,a;...            eight rods, the host's goalie, defense, midfield, attack, then the guest's. Fewer: the rest
//                               stand as in the default pose. rods=0: all straight and centred
//   sc=a,b  target=5|7|10       the score (host, guest)
//   gap=<metres>                two devices: the extra strip at halfway. Default: 60 CSS px of plastic
//   held=def,off                handles shown as held
//   anim=1                      rods, men and ball move on a loop, and the note prints the time a frame takes
//   fx=kick|shot|goal|own|win   one event, stopped at=<ms> after it (shot: the ball has come in along vel)
//   adapt=1                     let the view make its picture smaller when frames come late (off here: stills)
//   sky=<seconds>               Cosmic: the sky's clock held there       quiet=1   no note in the corner
// Console: __fb.view, __fb.state, __fb.draw(), __fb.cost(n, 'all' | 'match' | 'ball') (milliseconds a frame, by drawing n
//   moved frames and waiting for the GPU after the last), __fb.costs() (the best of eight of each), __fb.check()
//   (toWorld against toScreen). <html data-settled="1"> once the picture is done.

import { createView, duoScale } from '../games/foosball/view.js';
import { TABLE, RODS, SIDES, goalY } from '../games/foosball/table.js';

const qs = new URLSearchParams(location.search);
const nums = (k, d) => (qs.has(k) ? qs.get(k).split(',').map(Number).map((v, i) => (Number.isFinite(v) ? v : d[i])) : d);
const pick = (k, list, d) => (list.includes(qs.get(k)) ? qs.get(k) : d);
const role = pick('role', ['host', 'guest'], 'solo'), pov = role !== 'solo' ? role : pick('pov', ['guest'], 'host');
const names = ['arcade', 'retro', 'cosmic'], look = Math.max(0, names.indexOf(qs.get('scene') || 'arcade')), anim = qs.get('anim') === '1';
if (qs.get('quiet') === '1') document.body.classList.add('quiet');
const gap = role === 'solo' ? 0 : qs.has('gap') ? Number(qs.get('gap')) || 0 : 60 / duoScale(innerWidth, innerHeight);

// a moment of play: one side shoots, the other's men are at all angles
const POSE = [[0.03, 0.05], [-0.06, 0.12], [0.02, 0.75], [0.05, -0.35], [-0.04, 0.0], [0.07, -0.1], [-0.03, 0.2], [0.04, 0.95]];
const rods = qs.get('rods') === '0' ? POSE.map(() => [0, 0]) : POSE.map((p, i) => { const q = qs.has('rods') && qs.get('rods').split(';')[i]; return q ? q.split(',').map(Number) : p; });
const B = qs.get('ball') === 'none' ? null : nums('ball', [0.09, 0.30 + gap / 2]), V = nums('vel', [0, 0]), SC = nums('sc', [3, 2]);
const state = {
  t: 0, gap, phase: 'play', score: [SC[0], SC[1]], target: Number(qs.get('target')) || 5, server: 'host', n: 1, last: null, goal: null, winner: null,
  ball: { x: B ? B[0] : 0, y: B ? B[1] : 0, vx: V[0], vy: V[1], spin: 0, live: !!B },
  rods: { host: rods.slice(0, 4).map(([s, a]) => ({ s, a, vs: 0, va: 0 })), guest: rods.slice(4).map(([s, a]) => ({ s, a, vs: 0, va: 0 })) },
};
state.want = state.rods;

const stage = document.getElementById('stage'), note = document.getElementById('note'), t0 = performance.now();
const view = createView(stage, { role, pov, view: qs.get('view') === '1' ? 1 : 0, look, adapt: qs.get('adapt') === '1', pads: pick('pads', ['near', 'both', 'none'], 'near'), gapPx: role === 'solo' ? 0 : gap * duoScale(innerWidth, innerHeight), gap });
const makeMs = performance.now() - t0;
if (qs.has('sky')) view.setSky({ at: Number(qs.get('sky')) || 0 });
for (const h of (qs.get('held') || '').split(',')) if (h) for (const s of SIDES) view.setHeld(s, h, true);

/** Everything on the move: rods sliding and kicking out of step, the ball shot from end to end off the walls. */
let goalAt = 6;
function loop(t) {
  SIDES.forEach((side, k) => state.rods[side].forEach((r, i) => {
    const p = t * (1.1 + 0.23 * i) + k * 1.7 + i; r.s = RODS[i].travel * 0.9 * Math.sin(p * 1.6);
    const c = (t * 0.7 + i * 0.27 + k * 0.4) % 1; r.a = c < 0.12 ? -0.7 * (c / 0.12) : c < 0.2 ? -0.7 + 1.8 * ((c - 0.12) / 0.08) : 1.1 * Math.max(0, 1 - (c - 0.2) / 0.3);
  }));
  const b = state.ball, L = goalY('host', gap) - TABLE.BALL_R, X = TABLE.W / 2 - TABLE.BALL_R, tri = (u) => 1 - 4 * Math.abs((((u % 1) + 1) % 1) - 0.5), v = 0.55, x0 = b.x, y0 = b.y;
  b.x = X * tri(t * 0.31 + 0.1); b.y = L * tri(t * v); b.live = true; const dt = Math.max(1e-3, t - state.t || 0.016); b.vx = (b.x - x0) / dt; b.vy = (b.y - y0) / dt; if (Math.hypot(b.vx, b.vy) > 14) b.vx = b.vy = 0;
  if (t > goalAt) { goalAt = t + 6; const to = Math.round(t / 6) % 2 ? 'host' : 'guest'; state.score[to === 'host' ? 0 : 1] = (state.score[to === 'host' ? 0 : 1] + 1) % (state.target + 1); view.event({ k: 'goal', to, by: to, own: false, x: 0.03, score: state.score, speed: 5 }); }
  state.t = t;
}

let last = performance.now(), ms = 0, sum = 0, cnt = 0, worst = 0, line = '', beat = 0;
function draw() {
  if (fb.pause) return;
  const now = performance.now(), gone = now - last; last = now;
  if (anim) loop(state.t + Math.min(0.05, gone / 1000));
  const a = performance.now(), drew = view.draw(state, now);
  if (drew) { ms = performance.now() - a; sum += gone; cnt++; worst = Math.max(worst, gone); }
  if (anim && view.settled && now - beat > 2000) { if (beat) line = `\n${(sum / Math.max(1, cnt)).toFixed(1)} ms a frame, the longest ${worst.toFixed(0)}; ${JSON.stringify(cost(60))} to draw one`; beat = performance.now(); sum = cnt = worst = 0; last = beat; }
  if (view.settled) document.documentElement.dataset.settled = '1';
  note.textContent = `${names[look]} ${role} ${pov} ready ${view.ready} settled ${view.settled} bake ${view.stats.bakeMs.toFixed(0)} ms  frames ${view.stats.frames} skipped ${view.stats.skipped}  cpu ${ms.toFixed(2)} ms${line}${view.failed ? '\n' + view.failed : ''}` + (window.__errors.length ? `\n${window.__errors[0]}` : '');
}
/**
 * Milliseconds a frame: n frames, then a one-pixel read that waits for the GPU. what: 'all', every rod slides and
 * turns and the ball rolls; 'match', two rods of each side and the ball, as people play; 'ball', the ball alone.
 */
function cost(n = 200, what = 'all') {
  const gl = view.canvas.getContext('webgl2'), px = new Uint8Array(4), wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const b = state.ball, keep = JSON.stringify([state.rods, b]), go = { all: [0, 1, 2, 3], match: [1, 2], ball: [] }[what], move = [...go.map((i) => state.rods.host[i]), ...go.map((i) => state.rods.guest[i])], was = move.map((r) => [r.s, r.a]), x = b.x, y = b.y;
  wait(); const t = performance.now(); let cpu = 0;
  for (let i = 0; i < n; i++) {
    const k = Math.sin(i * 0.21) - 0.5; move.forEach((r, j) => { r.s = was[j][0] + 0.01 * k; r.a = was[j][1] + 0.2 * k; }); b.x = x + 0.03 * k; b.y = y + 0.05 * k;
    const a = performance.now(); view.draw(state, t + i * 16); cpu += performance.now() - a;
  }
  wait(); const end = performance.now(), [q, e] = JSON.parse(keep); Object.assign(b, e); for (const s of ['host', 'guest']) q[s].forEach((r, i) => Object.assign(state.rods[s][i], r));
  return { perFrame: +((end - t) / n).toFixed(2), cpu: +(cpu / n).toFixed(2) };
}
/** The best of eight goes at each of the three. */
function costs(n = 60) { const o = { all: 99, match: 99, ball: 99 }; for (let i = 0; i < 8; i++) for (const k in o) o[k] = Math.min(o[k], cost(n, k).perFrame); return o; }
const fb = { view, state, draw, pause: false, makeMs, cost, costs, posed: !qs.has('fx') };
window.__fb = fb;
/** The largest error, CSS px, of a round trip from the screen to the playfield and back. */
fb.check = () => { let w = 0; for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) { const px = (innerWidth * i) / 10, py = (innerHeight * j) / 10, q = view.toWorld(px, py); if (!q) continue; const s = view.toScreen(q.x, q.y, 0); w = Math.max(w, Math.hypot(s.x - px, s.y - py)); } return w; };
if (qs.has('fx')) (function go() {
  if (!view.settled) { setTimeout(go, 50); return; }
  fb.pause = true; const name = qs.get('fx'), now = performance.now(), b = state.ball, x = b.x, y = b.y, v = Math.hypot(b.vx, b.vy);
  const ev = { kick: { k: 'man', side: 'host', rod: 2, man: 2, x, y, speed: v || 5, kick: true }, shot: { k: 'man', side: b.vy < 0 ? 'host' : 'guest', rod: 3, man: 1, x: x - b.vx * 0.05, y: y - b.vy * 0.05, speed: v || 6, kick: true }, goal: { k: 'goal', to: 'host', by: 'host', own: false, x: 0.02, score: state.score, speed: 6 }, own: { k: 'goal', to: 'guest', by: 'host', own: true, x: 0.02, score: state.score, speed: 3 }, win: { k: 'over', winner: 'host', score: state.score } }[name];
  const at = Number(qs.get('at')) || { kick: 90, shot: 50, goal: 420, own: 420, win: 600 }[name] || 100;
  if (name === 'shot') for (let i = 14; i >= 0; i--) { b.x = x - (b.vx * i) / 60; b.y = y - (b.vy * i) / 60; if (i === 3) view.event(ev, now + at - 50); view.draw(state, now + at - i * 16.7); }
  else { if (name === 'goal' || name === 'own') { b.live = false; state.phase = 'goal'; } view.event(ev, now); view.draw(state, now + 1); for (let i = 1; i <= 6; i++) view.draw(state, now + (at * i) / 6); }
  fb.posed = true;
})();
draw();
setInterval(draw, anim ? 8 : 16);
addEventListener('resize', () => view.resize());
