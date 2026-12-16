// Skee Ball 3D art check: the machine from every camera, a canned ball flight (no sim: simple
// maths on GEO), buttons for each light, a score stepper and a frame-time readout.
// ?bare=1 hides the buttons. Query: view=stand|top|ball|front|orbit|glide  w= h= dpr=  t=<seconds
// into the canned flight, frozen>  ring=<id>&lt=<seconds after its flash>  dim=1  show=<seconds into the show>
// score= left= wait= locked=1  orbit=<degrees>  glide=<0..1>  nb=0  target=<ring id>.
// For the CDP driver: window.art (setView, setT, fire, bench, ...).

import { geometry } from '../games/skee3d/tuning.js';
import { soloWorld, viewCamera, ballCamera, blendCamera } from '../games/skee3d/camera.js';
import { createView, lookCamera } from '../games/skee3d/view.js';
import { createLights } from '../games/skee3d/lights.js';
import { frontPose, glideCamera, displayText } from '../games/skee3d/front.js';

// ---- the canned flight: lane, hop, air, the board, over a ring's wall, down the hole ----------------

/** Frames every 1/240 s: { t, p, q, v, state }. Not the sim: just enough physics to look right. */
export function makeFlight(geo, targetId = 'c40', speed = 3.2, xLane = 0.0) {
  const r = geo.ballR;
  const g = 9.81;
  const B = geo.board;
  const n = B.n;
  const org = B.origin;
  const dt = 1 / 240;
  const frames = [];
  let t = 0;
  let q = [0, 0, 0, 1];
  const p = [xLane, geo.hand[1], r];
  const v = [0, speed, 0];
  const w = [-speed / r, 0, 0];
  const push = (state) => frames.push({ t, p: p.slice(), q: q.slice(), v: v.slice(), state });
  const spin = () => {
    const h = 0.5 * dt;
    const [x, y, z, ww] = q;
    const nx = x + h * (w[0] * ww + w[1] * z - w[2] * y);
    const ny = y + h * (w[1] * ww + w[2] * x - w[0] * z);
    const nz = z + h * (w[2] * ww + w[0] * y - w[1] * x);
    const nw = ww - h * (w[0] * x + w[1] * y + w[2] * z);
    const l = Math.hypot(nx, ny, nz, nw);
    q = [nx / l, ny / l, nz / l, nw / l];
  };
  // lane and hop: the ball's centre rides r above the surface along its normal
  let y = p[1];
  while (y < geo.hop.y1 - 1e-5) {
    const hz = geo.hopZ(y);
    const k = Math.sqrt(1 + hz.slope * hz.slope);
    y += (speed / k) * dt;
    const h2 = geo.hopZ(Math.min(y, geo.hop.y1));
    const k2 = Math.sqrt(1 + h2.slope * h2.slope);
    p[1] = y - (r * h2.slope) / k2;
    p[2] = h2.z + r / k2;
    v[1] = speed / k2;
    v[2] = (speed * h2.slope) / k2;
    t += dt;
    spin();
    push(y < geo.hop.y0 ? 'lane' : 'hop');
  }
  // the air
  let bounces = 0;
  const dist = () => (p[0] - org[0]) * n[0] + (p[1] - org[1]) * n[1] + (p[2] - org[2]) * n[2] - r;
  while (t < 6) {
    v[2] -= g * dt;
    p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
    t += dt;
    spin();
    const d = dist();
    if (d <= 0 && v[0] * n[0] + v[1] * n[1] + v[2] * n[2] < 0) {
      const vn = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
      p[0] -= d * n[0]; p[1] -= d * n[1]; p[2] -= d * n[2];
      for (let i = 0; i < 3; i++) v[i] = (v[i] - vn * n[i]) * 0.85 - 0.34 * vn * n[i];
      bounces++;
      push('board');
      if (bounces >= 1) break;
      continue;
    }
    push('air');
  }
  // from here: over the ring's wall and down the hole, a pursuit curve
  const ring = geo.rings.find((q2) => q2.id === targetId) || geo.rings[3];
  const b0 = geo.toBoard(p);
  const hc = ring.hole.c;
  const dst = Math.hypot(hc[0] - b0[0], hc[1] - b0[1]);
  const T = 0.55 + dst * 0.9;
  const steps = Math.round(T / dt);
  const ap = geo.fromBoard(0, 0, 0);
  void ap;
  const startH = b0[2];
  const wallH = ring.wallH;
  for (let i = 1; i <= steps; i++) {
    const s = i / steps;
    const e = s * s * (3 - 2 * s);
    const u = b0[0] + (hc[0] - b0[0]) * e;
    const vv = b0[1] + (hc[1] - b0[1]) * e;
    // a couple of small hops then the arc over the wall
    const hh = r + (startH - r) * (1 - e) + (wallH + 0.02) * Math.sin(Math.PI * e) * 1.0 + 0.012 * Math.abs(Math.sin(Math.PI * s * 3)) * (1 - e);
    const pp = geo.fromBoard(u, vv, hh);
    v[0] = (pp[0] - p[0]) / dt; v[1] = (pp[1] - p[1]) / dt; v[2] = (pp[2] - p[2]) / dt;
    p[0] = pp[0]; p[1] = pp[1]; p[2] = pp[2];
    t += dt;
    spin();
    push('board');
  }
  // down the hole
  const dropStart = frames.length;
  let hdrop = r;
  let vdrop = 0;
  while (hdrop > -0.17) {
    vdrop += g * dt;
    hdrop -= vdrop * dt;
    const pp = geo.fromBoard(hc[0], hc[1], hdrop);
    p[0] = pp[0]; p[1] = pp[1]; p[2] = pp[2];
    t += dt;
    spin();
    push('drop');
  }
  frames.dropAt = frames[dropStart].t;
  frames.end = t;
  frames.ring = ring.id;
  return frames;
}

// ---- the page ---------------------------------------------------------------------------------

if (typeof document !== 'undefined') main();

function main() {
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const geo = geometry();
  const canvas = $('cv');
  const view = createView({ canvas, geo, look: { neighbours: qs.get('nb') !== '0' } });
  const lights = createLights({ geo });
  view.setLights(lights);
  view.setDisplay(displayText({ headline: 'SKEE BALL 290', sub: 'A NEW HIGH SCORE ON THIS IPAD.' }));

  const S = {
    view: qs.get('view') || 'stand',
    w: +qs.get('w') || 0,
    h: +qs.get('h') || 0,
    dpr: +qs.get('dpr') || 2,
    score: qs.has('score') ? +qs.get('score') : 240,
    left: qs.has('left') ? +qs.get('left') : 5,
    wait: qs.has('wait') ? +qs.get('wait') : 5,
    locked: qs.get('locked') === '1',
    orbit: qs.has('orbit') ? +qs.get('orbit') : 0,
    glide: qs.has('glide') ? +qs.get('glide') : 0,
    frozenT: qs.has('t') ? +qs.get('t') : null,
    target: qs.get('target') || 'c40',
    loop: false,
    slow: false,
    time: 0,
  };
  let flight = null;
  let flightT = -1; // < 0: not flying
  let dropped = false;
  let ballCam = null;
  let standCam = null;
  let world = null;
  let cam = null;
  const camOut = lookCamera([0, 0, 1], [0, 1, 1], 100, 100);
  const camOut2 = lookCamera([0, 0, 1], [0, 1, 1], 100, 100);
  const ballObj = { p: [0, 0, 0], v: [0, 0, 0], live: true, dropped: false };
  const scene = { balls: [], waiting: S.wait, score: S.score, ballsLeft: S.left, time: 0, front: 0, locked: false };
  const handBall = { p: [geo.hand[0], geo.hand[1], geo.hand[2]], q: [0, 0, 0, 1], wood: 0 };
  const flyBall = { p: [0, 0, 0], q: [0, 0, 0, 1], wood: 4 };

  function size() {
    let w = S.w, h = S.h;
    if (!w || !h) {
      const sel = $('size') ? $('size').value : 'fit';
      if (sel && sel !== 'fit') { [w, h] = sel.split('x').map(Number); }
      else { w = innerWidth; h = Math.max(300, innerHeight - (document.body.classList.contains('bare') ? 0 : $('bar').offsetHeight + 30)); }
    }
    return [w, h];
  }

  function layout() {
    const [w, h] = size();
    view.resize(w, h, S.dpr);
    world = soloWorld(h, w);
    standCam = viewCamera('stand', world, geo);
    ballCam = null;
    cam = standCam;
  }

  function startFlight() {
    flight = makeFlight(geo, S.target);
    flightT = 0;
    dropped = false;
    ballCam = null;
    ballObj.dropped = false;
    lights.dimRoom(false);
  }

  function cameraFor(dt) {
    const v = S.view;
    if (v === 'stand') return standCam;
    if (v === 'top') return viewCamera('top', world, geo);
    if (v === 'front') return frontPose(world, geo);
    if (v === 'glide') return glideCamera(standCam, frontPose(world, geo), S.glide, camOut);
    if (v === 'orbit') {
      const a = ((S.orbit + 270) * Math.PI) / 180;
      const R = 1.7;
      const c = [0, 3.0, 0.3];
      return lookCamera([c[0] + R * Math.cos(a), c[1] + R * Math.sin(a), 0.85], c, world.W, world.L, 55, camOut);
    }
    if (v === 'ball') {
      if (flight && flightT >= 0 && flightT < flight.end + 0.8) {
        ballObj.dropped = dropped;
        ballCam = ballCamera(world, geo, ballObj, ballCam || standCam, dt, ballCam && ballCam.kind === 'ball' ? ballCam : camOut2);
        return ballCam;
      }
      return standCam;
    }
    return standCam;
  }

  function frameAt(tt) {
    // the canned flight sampled at tt (clamped)
    const idx = Math.min(flight.length - 1, Math.max(0, Math.floor(tt * 240)));
    return flight[idx];
  }

  let last = 0;
  let acc = 0;
  const times = [];
  function tick(now) {
    const nowS = now / 1000;
    let dt = last ? Math.min(0.05, nowS - last) : 1 / 60;
    last = nowS;
    update(dt);
    times.push(dt * 1000);
    if (times.length > 120) times.shift();
    requestAnimationFrame(tick);
  }

  function update(dt) {
    S.time += dt;
    if (flight && flightT >= 0) {
      if (S.frozenT == null) flightT += dt * (S.slow ? 0.25 : 1);
      else flightT = S.frozenT;
      const fr = frameAt(Math.min(flightT, flight.end));
      const gone = flightT > flight.end;
      if (flightT >= flight.dropAt && !dropped) {
        dropped = true;
        lights.ring(flight.ring);
        if (geo.rings.find((r) => r.id === flight.ring).value === 100) lights.show100();
      }
      scene.balls.length = 0;
      scene.balls.push(handBall.p[1] ? handBall : handBall);
      if (!gone && fr) {
        flyBall.p[0] = fr.p[0]; flyBall.p[1] = fr.p[1]; flyBall.p[2] = fr.p[2];
        flyBall.q = fr.q;
        scene.balls.push(flyBall);
        ballObj.p[0] = fr.p[0]; ballObj.p[1] = fr.p[1]; ballObj.p[2] = fr.p[2];
        ballObj.v = fr.v;
      }
      if (flightT > flight.end + 1.2) {
        if (S.loop) startFlight();
        else { flightT = -1; scene.balls.length = 0; scene.balls.push(handBall); ballCam = null; }
      }
    }
    lights.step(dt);
    scene.waiting = S.wait;
    scene.score = S.score;
    scene.ballsLeft = S.left;
    scene.time = S.time;
    scene.locked = S.locked;
    scene.front = S.view === 'front' ? 1 : S.view === 'glide' ? S.glide : 0;
    cam = cameraFor(dt);
    view.draw(cam, scene);
  }

  // ---- buttons ----
  const btns = document.querySelectorAll('[data-view]');
  function setView(v) {
    S.view = v;
    btns.forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    if (v === 'glide') glideAnim();
    if (v === 'ball') startFlight();
  }
  let glideRaf = 0;
  function glideAnim() {
    if (qs.has('glide')) return;
    const t0 = performance.now();
    cancelAnimationFrame(glideRaf);
    const f = (n) => {
      S.glide = Math.min(1, (n - t0) / 1800);
      if (S.glide < 1 && S.view === 'glide') glideRaf = requestAnimationFrame(f);
    };
    glideRaf = requestAnimationFrame(f);
  }
  btns.forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  const on = (id, fn) => { const e = $(id); if (e) e.addEventListener('click', fn); };
  on('fly', () => { startFlight(); });
  on('fire', () => lights.ring($('ring').value));
  on('mfast', () => lights.marquee('fast'));
  on('mrace', () => lights.marquee('race', 2));
  on('show', () => lights.show100());
  on('sm', () => { S.score = Math.max(0, S.score - 10); $('score').textContent = S.score; });
  on('sp', () => { S.score = Math.min(999, S.score + 10); $('score').textContent = S.score; });
  on('lm', () => { S.left = Math.max(0, S.left - 1); $('left').textContent = S.left; });
  on('lp', () => { S.left = Math.min(9, S.left + 1); $('left').textContent = S.left; });
  on('wm', () => { S.wait = Math.max(0, S.wait - 1); $('wait').textContent = S.wait; });
  on('wp', () => { S.wait = Math.min(9, S.wait + 1); $('wait').textContent = S.wait; });
  if ($('dim')) $('dim').addEventListener('change', () => lights.dimRoom($('dim').checked));
  if ($('loop')) $('loop').addEventListener('change', () => { S.loop = $('loop').checked; });
  if ($('slow')) $('slow').addEventListener('change', () => { S.slow = $('slow').checked; });
  if ($('locked')) $('locked').addEventListener('change', () => { S.locked = $('locked').checked; });
  if ($('target')) $('target').addEventListener('change', () => { S.target = $('target').value; });
  if ($('size')) $('size').addEventListener('change', layout);
  if ($('dpr')) $('dpr').addEventListener('change', () => { S.dpr = +$('dpr').value; layout(); });
  if ($('nb')) $('nb').addEventListener('change', () => { /* the neighbours are a creation option: reload */ const u = new URL(location.href); u.searchParams.set('nb', $('nb').checked ? '1' : '0'); location.href = u; });
  addEventListener('resize', layout);
  if ($('score')) { $('score').textContent = S.score; $('left').textContent = S.left; $('wait').textContent = S.wait; }
  if ($('dpr')) $('dpr').value = String(S.dpr);

  const bench = (n = 240) => {
    // GPU-bound timing: draw n frames back to back and finish each one
    const gl = view.kit.gl;
    const ts = []; const px = new Uint8Array(4);
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      lights.step(1 / 60);
      scene.time += 1 / 60;
      view.draw(cam, scene);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      ts.push(performance.now() - t0);
    }
    ts.sort((a, b) => a - b);
    return { median: +ts[n >> 1].toFixed(2), p95: +ts[Math.floor(n * 0.95)].toFixed(2), worst: +ts[n - 1].toFixed(2), calls: view.stats.calls, tris: Math.round(view.stats.tris), size: [canvas.width, canvas.height] };
  };
  on('bench', () => { const r = bench(240); $('fps').textContent = ` median ${r.median} ms, worst ${r.worst} ms, ${r.calls} calls, ${r.tris} tris`; });
  setInterval(() => {
    const e = $('fps');
    if (!e || !times.length || e.dataset.keep) return;
    const s = times.slice().sort((a, b) => a - b);
    e.textContent = ` ${Math.round(1000 / s[s.length >> 1])} fps, ${view.stats.calls} calls`;
  }, 500);

  layout();
  setView(S.view);
  if (S.view === 'ball' || S.frozenT != null) { if (!flight) startFlight(); if (S.frozenT != null) flightT = S.frozenT; }
  if (qs.has('ring')) { lights.ring(qs.get('ring')); const lt = +qs.get('lt') || 0; for (let i = 0; i < Math.round(lt * 60); i++) lights.step(1 / 60); }
  if (qs.get('dim') === '1') { lights.dimRoom(true); for (let i = 0; i < 120; i++) lights.step(1 / 60); if ($('dim')) $('dim').checked = true; }
  if (qs.has('show')) { lights.show100(); for (let i = 0; i < Math.round(+qs.get('show') * 60); i++) lights.step(1 / 60); }
  if (qs.get('mq')) lights.marquee(qs.get('mq'), 99);
  if (qs.has('front')) view.setDisplay(displayText({ headline: 'SKEE BALL ' + S.score, sub: qs.get('front') || 'A NEW HIGH SCORE ON THIS IPAD.', lines: ['9 TICKETS'] }));
  scene.balls.push(handBall);

  window.art = {
    S, geo, view, lights, scene,
    layout, setView, startFlight, bench, update,
    setT(t) { if (!flight) startFlight(); S.frozenT = t; flightT = t; },
    fire(id, after = 0) { lights.ring(id); for (let i = 0; i < Math.round(after * 60); i++) lights.step(1 / 60); },
    ready: true,
  };
  if (qs.has('bench')) { $('fps') && ($('fps').dataset.keep = '1'); window.art.benchResult = bench(+qs.get('bench') || 240); }
  requestAnimationFrame(tick);
}
