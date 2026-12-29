// Air Hockey on two paired devices (tools/recroom-store-pair.mjs, tab a the host, tab b the guest).
// Each tab plays its own mallet with ordinary pointer events. The host's score is set to 3-2, and the
// picture is taken as the puck goes up the host's half towards the seam.
const autopilot = `(() => {
  const play = window.__rr.play;
  const cv = play.canvasRink;
  const host = play.role === 'host';
  let down = false, mx = null, my = null, prev = performance.now(), still = 0, sx = 0, sy = 0, tried = 0;
  const ev = (type) => {
    const [x, y] = play.view.worldToScreen(mx, my);
    cv.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
  };
  setInterval(() => {
    const now = performance.now(), dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    const c = play.cfg, st = host ? play.sim && play.sim.state : null, sn = play.snapshot;
    if (!c || (host ? !st : !sn)) return;
    const H = c.H, W = c.W, bottom = 2 * H + c.G;
    const p = host ? st.puck : { x: sn.p[0], y: sn.p[1], vx: sn.p[2], vy: sn.p[3] };
    const phase = host ? st.phase : sn.ph;
    // Everything below is worked out as if this player sat at the bottom (y measured down to their goal).
    const flip = (y) => (host ? y : bottom - y);
    const py = flip(p.y);
    if (mx === null) { mx = W / 2; my = bottom - H * 0.2; }
    if (host) {
      st.score.host = 3; st.score.guest = 2;
      if (Math.hypot(p.x - sx, p.y - sy) > c.malletR * 2) { sx = p.x; sy = p.y; still = now; }
      else if (phase === 'play' && now - still > 2500) { p.x = W * 0.4; p.y = H + c.G + H * 0.3; p.vx = -W * 0.3; p.vy = H * 0.5; still = now; }
    }
    let tx = W / 2 + (p.x - W / 2) * 0.55, ty = bottom - H * 0.2, speed = H * 1.5;
    if (phase === 'play' && py > H + c.G + H * 0.08) {
      if (py < my - c.malletR * 0.6) { tx = p.x + (p.x - W / 2) * (host ? 0.12 : -0.05); ty = py - H * 0.06; speed = H * 1.8; }
      else { tx = p.x + (p.x < W / 2 ? 1 : -1) * c.malletR * 2.2; ty = bottom - c.malletR * 1.1; }
    }
    const dx = tx - mx, dy = ty - my, d = Math.hypot(dx, dy), k = d > speed * dt ? (speed * dt) / d : 1;
    mx += dx * k; my += dy * k;
    // the mallet is kept in the player's own coordinates; the event is sent in the table's
    const wx = mx, wy = flip(my), ox = mx, oy = my;
    mx = wx; my = wy;
    // a touch on one's own half is how a player says ready
    if (phase === 'ready' && now - tried > 600) { if (down) ev('pointerup'); down = false; tried = now; }
    if (!down) { ev('pointerdown'); down = true; } else ev('pointermove');
    mx = ox; my = oy;
  }, 16);
  return true;
})()`;

const good = `(() => {
  const play = window.__rr.play, c = play.cfg, s = play.sim.state, p = s.puck, H = c.H, W = c.W;
  const top = H + c.G;
  return s.phase === 'play' && play.debug().feel.replay.st !== 'play'
    && p.vy < -H * 0.35 && p.vy > -H * 3 && p.y > top + H * 0.06 && p.y < top + H * 0.36 && p.x > W * 0.2 && p.x < W * 0.8
    && Math.abs(s.mallets.host.x - W / 2) < W * 0.38 && Math.abs(s.mallets.guest.x - W / 2) < W * 0.38
    && s.mallets.guest.y > H * 0.1 && s.mallets.host.y < top + H * 0.92;
})()`;

// The picture takes a moment to save and the ball does not wait. So the host's tab watches for the moment
// itself and tells both tabs to stop drawing (requestAnimationFrame is cut off): each screen then holds
// the last frame it drew while it is saved.
const freeze = `(() => {
  const ch = new BroadcastChannel('rr-shot');
  const stop = () => { window.requestAnimationFrame = () => 0; window.__frozen = true; };
  ch.onmessage = stop;
  window.__watch = (test) => setInterval(() => { if (!window.__frozen && test()) { ch.postMessage(1); stop(); } }, 4);
  return true;
})()`;

export default async ({ a, b, sleep, both }) => {
  await a.eval(freeze);
  await b.eval(freeze);
  await a.eval(autopilot);
  await b.eval(autopilot);
  await sleep(9000);
  await a.eval(`window.__watch(() => ${good}), true`);
  const t0 = Date.now();
  let ok = false;
  while (!ok && Date.now() - t0 < 90000) ok = await a.eval('!!window.__frozen'), await sleep(100);
  if (!ok) console.log('no good moment: the picture is whatever was on screen');
  await both('final');
};
