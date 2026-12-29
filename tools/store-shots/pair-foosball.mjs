// Foosball on two paired devices (tools/recroom-store-pair.mjs, tab a the host, tab b the guest; style=0,
// seen from above, where both pads lie on one board). Each tab works its own two thumb pads with ordinary pointer events. The score is set to
// 3-2, and the picture is taken just after a shot, with the ball running near the seam.
const autopilot = `(() => {
  const play = window.__rr.play;
  const stage = play.stage;
  const view = play.view;
  const me = play.side, end = me === 'host' ? 1 : -1;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rodsOf = { def: [0.525, 0.375], off: [0.075, -0.225] };
  const ev = (t, type) => stage.dispatchEvent(new PointerEvent(type, { pointerId: t.id, pointerType: 'touch', clientX: t.x, clientY: t.y, bubbles: true }));
  let thumbs = null, prev = performance.now();
  setInterval(() => {
    const now = performance.now(), dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    if (!view.layout || !play.up) return;
    if (!thumbs) {
      thumbs = view.padRects().filter((p) => p.side === me).map((p, i) => {
        const x = p.plate.x + p.plate.w * (i ? 0.75 : 0.25), y = p.plate.y + p.plate.h / 2;
        return { id: 11 + i, x0: x, y0: y, x, y, name: view.handleAt(x, y).handle, kick: 0, rest: 0 };
      });
      thumbs.forEach((t) => ev(t, 'pointerdown'));
    }
    const live = play.live, b = live.ball;
    for (const s of [play.match, live]) { s.score[0] = 3; s.score[1] = 2; }
    const right = view.toScreen(0.1, 0, 0).x > view.toScreen(-0.1, 0, 0).x ? 1 : -1;
    const reach = view.padReach(me);
    const gap = live.gap || 0;
    for (const t of thumbs) {
      const at = rodsOf[t.name].find((u) => Math.abs(b.y * end - u - Math.sign(u) * gap / 2) < 0.075);
      const tx = t.x0 + right * clamp(b.x / 0.17 + Math.sin(now / 370 + t.id + end) * 0.2, -1, 1) * reach;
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
  }, 16);
  return true;
})()`;

const good = `(() => {
  const play = window.__rr.play, s = play.match, live = play.live, b = live.ball, v = Math.hypot(b.vx, b.vy);
  // between two rods, so that no man stands over the ball
  const clear = [1, -1].every((end) => [0.525, 0.375, 0.075, -0.225].every((u) => Math.abs(b.y - end * (u + Math.sign(u) * (live.gap || 0) / 2)) > 0.045));
  return clear && s.phase === 'play' && live.since > 1.3 && s.since > 1.3 && b.live && v > 0.3 && v < 2.5
    && Math.abs(b.y) > (live.gap || 0) / 2 + 0.05 && Math.abs(b.y) < (live.gap || 0) / 2 + 0.3 && Math.abs(b.x) < 0.26
    && live.rods.host.concat(live.rods.guest).some((r) => Math.abs(r.a) > 0.4) && play.hud.words().length === 0;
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
  while (!ok && Date.now() - t0 < 120000) ok = await a.eval('!!window.__frozen'), await sleep(100);
  if (!ok) console.log('no good moment: the picture is whatever was on screen');
  await both('final');
};
