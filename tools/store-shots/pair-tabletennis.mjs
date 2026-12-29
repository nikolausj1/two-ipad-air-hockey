// Ping Pong on two paired devices (tools/recroom-store-pair.mjs, tab a the host, tab b the guest; style=0,
// seen from above). Each tab plays its own paddle with ordinary pointer events. The score is set to 6-4,
// and the picture is taken in a rally with the ball near the seam.
const autopilot = `(() => {
  const play = window.__rr.play;
  const stage = play.stage;
  const me = play.side, end = me === 'host' ? 1 : -1;
  // x, y as the host would have them: y is the distance from the net towards this player's end
  let down = false, x = 0, y = 1.6, prev = performance.now(), serveAt = 0;
  const ev = (type) => {
    const p = play.view.toScreen(x, y * end, 0);
    stage.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', clientX: p.x, clientY: p.y + 34, bubbles: true }));
  };
  setInterval(() => {
    const now = performance.now(), dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    if (!play.view.layout) return;
    const s = play.match, b = s.ball, by = b.y * end;
    s.score[0] = 6; s.score[1] = 4;
    let tx = 0, ty = 1.45, speed = 3;
    if (s.phase === 'serve' && s.server === me) {
      if (!serveAt) serveAt = now;
      const k = (now - serveAt) % 1600;
      if (k < 1100) { tx = 0.15 * end; ty = 2.05; }
      else { tx = -0.05 * end; ty = 1.1; speed = 5; }
    } else {
      serveAt = 0;
      if (s.phase === 'rally' && s.need === me) {
        tx = b.x + (b.x > 0 ? 0.03 : -0.03);
        ty = Math.max(1.0, Math.min(1.75, by + 0.12));
        speed = 4;
        if (s.bounces === 1 && by > 0.8) { ty = by - 0.15; speed = 1.6; }
      }
    }
    const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy), k = d > speed * dt ? (speed * dt) / d : 1;
    x += dx * k; y += dy * k;
    if (!down) { ev('pointerdown'); down = true; } else ev('pointermove');
  }, 16);
  return true;
})()`;

// The ball on the host's half and going towards the seam, both paddles well on their screens.
const good = `(() => {
  const s = window.__rr.play.match, b = s.ball;
  const seen = (side) => { const p = s.paddles[side]; return Math.abs(p.x) < 0.6 && Math.abs(p.y) < 1.65; };
  return s.phase === 'rally' && s.rally >= 4 && s.last === 'host' && b.y > 0.2 && b.y < 0.5 && b.z > 0.12 && Math.abs(b.x) < 0.5
    && seen('host') && seen('guest');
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
  await sleep(6000);
  await a.eval(`window.__watch(() => ${good}), true`);
  const t0 = Date.now();
  let ok = false;
  while (!ok && Date.now() - t0 < 90000) ok = await a.eval('!!window.__frozen'), await sleep(100);
  if (!ok) console.log('no good moment: the picture is whatever was on screen');
  await both('final');
};
