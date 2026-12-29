// Pop-A-Shot: a game in full swing, one ball dropping through the net, the next on its way.
// The coin and the first shot are real touches. The rest are the machine's own shots (the door the
// computer player uses), so the picture is the same on every device; the frame is then held.
export default ({ solo, flick, wait, js }, device) => {
  const coin = device === 'ipad' ? [0.431, 0.926] : [0.339, 0.894];
  const trayY = device === 'ipad' ? 0.905 : 0.897;

  const play = js(`(async () => {
    const { launch } = await import('./games/hoops/throw.js');
    const p = window.__rr.play, m = p.machines[0], g = m.geo;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const shoot = () => {
      const list = [];
      m.sim.grabbable(list);
      if (!list.length) return;
      const shot = launch({ x: 0, y: g.ballR * 3, power: 1, aim: 0 }, g, p.tuning);
      if (m.grab(list[0])) m.shoot(list[0], shot);
    };
    for (let i = 0; i < 8; i++) { shoot(); await sleep(900); }
    await sleep(1500);
    for (let i = 0; i < 3; i++) { shoot(); await sleep(330); }
    // hold the picture: one ball in the net, another still above the rim
    const raf = window.requestAnimationFrame.bind(window);
    const t0 = performance.now();
    await new Promise((done) => {
      const look = () => {
        const near = m.sim.balls.filter((b) => Math.abs(b.y - g.rimY) < 0.45);
        const inNet = near.some((b) => b.z < g.rimZ - 0.04 && b.z > g.rimZ - 0.3);
        const above = m.sim.balls.some((b) => b.z > g.rimZ + 0.1);
        if ((inNet && above) || performance.now() - t0 > 2500) {
          window.requestAnimationFrame = () => 0;
          done();
        } else raf(look);
      };
      raf(look);
    });
  })()`);

  const shot = (name, look, style) => ({
    name,
    steps: [...solo('hoops', { look, style }), flick(coin, coin, 60), wait(5000), flick([0.515, trayY], [0.505, trayY - 0.4], 110), wait(1500), play],
    at: [0],
  });
  return [shot('05-popashot', 0, 0), shot('05-popashot-b', 2, 1)];
};
