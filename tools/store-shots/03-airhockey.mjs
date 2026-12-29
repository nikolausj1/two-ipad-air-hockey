// Air Hockey: Start, then the page plays the near mallet itself (ordinary pointer events) until a goal
// The score is set to 3-2 (play.sim.state.score) so the board is not at 0-0; the picture is taken as the
// puck goes up the table. A puck left in one spot (the computer can pin it in a corner) is served again.
const autopilot = `new Promise((done) => {
  const play = window.__rr.play;
  const cv = play.canvasRink;
  const t0 = performance.now();
  let down = false, mx = null, my = null, prev = t0, still = 0, sx = 0, sy = 0;
  const ev = (type) => {
    const [x, y] = play.view.worldToScreen(mx, my);
    cv.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
  };
  const tick = () => {
    const now = performance.now(), dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    const s = play.sim.state, c = play.cfg, p = s.puck;
    const H = c.H, bottom = 2 * H + c.G, W = c.W;
    s.score.host = 3; s.score.guest = 2;
    if (Math.hypot(p.x - sx, p.y - sy) > c.malletR * 2) { sx = p.x; sy = p.y; still = now; }
    else if (s.phase === 'play' && now - still > 2500) { p.x = W * 0.4; p.y = H + c.G + H * 0.3; p.vx = -W * 0.3; p.vy = H * 0.5; still = now; }
    if (mx === null) { mx = W / 2; my = bottom - H * 0.2; }
    let tx = W / 2 + (p.x - W / 2) * 0.55, ty = bottom - H * 0.17, speed = H * 1.6;
    if (s.phase === 'play' && p.y > H + c.G + H * 0.08) {
      if (p.y < my - c.malletR * 0.6) { tx = p.x + (p.x - W / 2) * 0.12; ty = p.y - H * 0.06; speed = H * 1.9; }
      else { tx = p.x + (p.x < W / 2 ? 1 : -1) * c.malletR * 2.2; ty = bottom - c.malletR * 1.1; }
    }
    const dx = tx - mx, dy = ty - my, d = Math.hypot(dx, dy), k = d > speed * dt ? (speed * dt) / d : 1;
    mx += dx * k; my += dy * k;
    if (!down) { ev('pointerdown'); down = true; } else ev('pointermove');
    const age = now - t0;
    const good = age > 5000 && s.phase === 'play' && play.debug().feel.replay.st !== 'play'
      && p.vy < -H * 0.5 && p.y > H * 0.75 && p.y < H + c.G + H * 0.35 && p.x > W * 0.18 && p.x < W * 0.82
      && Math.abs(s.mallets.host.x - W / 2) < W * 0.36 && s.mallets.host.y - p.y < H * 0.55
      && Math.abs(s.mallets.guest.x - W / 2) < W * 0.3 && s.mallets.guest.y > H * 0.1;
    if (good || age > 90000) { window.__shot = { good, score: s.score, age, puck: [p.x / W, p.y / bottom] }; return done(1); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})`;

// If the moment never came (the picture is then whatever was on screen), the tool's output says so.
const report = `window.__shot.good || setTimeout(() => { throw new Error('no good moment: ' + JSON.stringify(window.__shot)); })`;

export const airhockey = (h, name, look) => ({
  name,
  steps: [...h.solo('airhockey', { look }), h.js(autopilot), h.js(report)],
  at: [0],
});

export default (h) => [airhockey(h, '03-airhockey', 2), airhockey(h, '03-airhockey-b', 0)];
