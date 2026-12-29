// Foosball: Start, then the page works the two thumb pads itself (ordinary pointer events): it slides the
// men to the ball and flicks when the ball is at a rod. The score is set to 3-2 (play.match.score) so the
// board is not at 0-0; the picture is taken just after a shot, with the ball running and a rod swung.
const autopilot = `new Promise((done) => {
  const play = window.__rr.play;
  const stage = play.stage;
  const t0 = performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const view = play.view;
  const thumbs = view.padRects().filter((p) => p.side === 'host').map((p, i) => {
    const x = p.plate.x + p.plate.w / 2, y = p.plate.y + p.plate.h / 2;
    return { id: 11 + i, x0: x, y0: y, x, y, name: view.handleAt(x, y).handle, kick: 0, rest: 0 };
  });
  const rodsOf = { def: [0.525, 0.375], off: [0.075, -0.225] };
  const ev = (t, type) => stage.dispatchEvent(new PointerEvent(type, { pointerId: t.id, pointerType: 'touch', clientX: t.x, clientY: t.y, bubbles: true }));
  thumbs.forEach((t) => ev(t, 'pointerdown'));
  let prev = t0;
  const tick = () => {
    const now = performance.now(), dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    const s = play.match, live = play.live, b = live.ball;
    s.score[0] = 3; s.score[1] = 2; live.score[0] = 3; live.score[1] = 2;
    const right = view.toScreen(0.1, 0, 0).x > view.toScreen(-0.1, 0, 0).x ? 1 : -1;
    const reach = view.padReach('host');
    for (const t of thumbs) {
      const at = rodsOf[t.name].find((u) => Math.abs(b.y - u) < 0.075);
      const tx = t.x0 + right * clamp(b.x / 0.17 + Math.sin(now / 370 + t.id) * 0.2, -1, 1) * reach;
      t.x += clamp(tx - t.x, -600 * dt, 600 * dt);
      if (at !== undefined && !t.kick && now > t.rest) t.kick = now;
      if (t.kick) {
        const k = now - t.kick;
        if (k < 70) t.y = t.y0 - k;
        else if (k < 450) t.y = t.y0 - 70 + 70 * ((k - 70) / 380);
        else { t.y = t.y0; t.kick = 0; t.rest = now + 80; }
      }
      ev(t, 'pointermove');
    }
    const age = now - t0;
    const good = age > 5000 && s.phase === 'play' && s.since > 1.3 && b.live && Math.hypot(b.vx, b.vy) > 0.6 && b.vy < 0
      && b.y > -0.3 && b.y < 0.3 && Math.abs(b.x) < 0.26
      && live.rods.host.some((r) => Math.abs(r.a) > 0.5);
    if (good || age > 90000) { window.__shot = { good, score: s.score, age, ball: [b.x, b.y] }; return done(1); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})`;

// If the moment never came (the picture is then whatever was on screen), the tool's output says so.
const report = `window.__shot.good || setTimeout(() => { throw new Error('no good moment: ' + JSON.stringify(window.__shot)); })`;

export const foosball = (h, name, look, style) => ({
  name,
  steps: [...h.solo('foosball', { look, style }), h.js(autopilot), h.js(report)],
  at: [0],
});

export default (h) => [foosball(h, '11-foosball', 1, 1), foosball(h, '11-foosball-b', 2, 1)];
