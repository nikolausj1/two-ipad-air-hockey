// Skee Ball, the first-person 3D machine: four good balls on the board, the fifth in the air.
// 04-skeeball uses the camera that follows the ball; -b the standing view.
// On one device the game starts from its card with no set-up screen; the machine is the menu's saved
// choice. The balls are rolled with the machine's own testRoll; the frame is then held.
export default ({ solo, js }) => {
  const play = (view, speed, height) => js(`(async () => {
    const p = window.__rr.play;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const ready = async () => { for (let n = 0; !p.handReady && n < 80; n++) await sleep(100); };
    p.setViewKind('${view}');
    for (const speed of [3.3, 3.75, 4.1, 3.45]) {
      await ready();
      p.testRoll({ speed, aimDeg: 0 });
      await sleep(300);
      for (let n = 0; p.sim.live && n < 150; n++) await sleep(40);
    }
    await ready();
    await sleep(900);
    p.testRoll({ speed: ${speed}, aimDeg: 0 });
    // hold the picture with the ball in the air over the board
    const raf = window.requestAnimationFrame.bind(window);
    const t0 = performance.now();
    await new Promise((done) => {
      const look = () => {
        const b = p.sim.ball;
        if ((b && b.p[1] > 2.65 && b.p[2] >= ${height}) || performance.now() - t0 > 2500) {
          window.requestAnimationFrame = () => 0;
          done();
        } else raf(look);
      };
      raf(look);
    });
  })()`);
  const shot = (name, view, speed, height) => ({
    name,
    steps: [js(`localStorage.setItem('recRoom.alley.machine', '3d')`), ...solo('alley', { start: false }), play(view, speed, height)],
    at: [0],
  });
  return [shot('04-skeeball', 'ball', 3.9, 0.4), shot('04-skeeball-b', 'stand', 3.6, 0.24)];
};
