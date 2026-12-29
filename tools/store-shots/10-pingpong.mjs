// Ping Pong: Start, then the page plays the near paddle itself (ordinary pointer events): it serves,
// follows the ball and returns it. The score is set to 6-4 (play.match.score) so the board is not at 0-0;
// the picture is taken in a rally, as a return is on its way to the net.
const autopilot = `new Promise((done) => {
  const play = window.__rr.play;
  const stage = play.stage;
  const t0 = performance.now();
  let down = false, x = 0, y = 1.6, prev = t0, serveAt = 0;
  const ev = (type) => {
    const p = play.view.toScreen(x, y, 0);
    stage.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', clientX: p.x, clientY: p.y + 34, bubbles: true }));
  };
  const tick = () => {
    const now = performance.now(), dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    const s = play.match, b = s.ball;
    s.score[0] = 6; s.score[1] = 4;
    let tx = 0, ty = 1.65, speed = 3;
    if (s.phase === 'serve' && s.server === 'host') {
      if (!serveAt) serveAt = now;
      const k = (now - serveAt) % 1600;
      if (k < 1100) { tx = 0.15; ty = 2.05; }
      else { tx = -0.05; ty = 1.1; speed = 5; }
    } else {
      serveAt = 0;
      if (s.phase === 'rally' && s.need === 'host') {
        tx = b.x + (b.x > 0 ? 0.03 : -0.03);
        ty = Math.max(1.0, Math.min(1.9, b.y + 0.12));
        speed = 4;
        if (s.bounces === 1 && b.y > 0.8) { ty = b.y - 0.15; speed = 1.6; }
      }
    }
    const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy), k = d > speed * dt ? (speed * dt) / d : 1;
    x += dx * k; y += dy * k;
    if (!down) { ev('pointerdown'); down = true; } else ev('pointermove');
    const age = now - t0;
    const good = s.phase === 'rally' && s.rally >= 4 && age > 5000
      && s.last === 'host' && b.y > 0.55 && b.y < 1.15 && b.z > 0.16 && Math.abs(b.x) < 0.5;
    if (good || age > 100000) { window.__shot = { good, score: s.score, rally: s.rally, age, ball: [b.x, b.y, b.z] }; return done(1); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})`;

// If the moment never came (the picture is then whatever was on screen), the tool's output says so.
const report = `window.__shot.good || setTimeout(() => { throw new Error('no good moment: ' + JSON.stringify(window.__shot)); })`;

export const pingpong = (h, name, look, style) => ({
  name,
  steps: [...h.solo('tabletennis', { look, style }), h.js(autopilot), h.js(report)],
  at: [0],
});

export default (h) => [pingpong(h, '10-pingpong', 2, 1), pingpong(h, '10-pingpong-b', 0, 1)];
