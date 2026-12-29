// Bowling, the first-person lane: a few frames on the scoreboard, then the ball in the pins.
// The balls are the computer player's own throws (bot.js chooseShot, seeded so they repeat) rolled
// through the table as a flick would be; the frame is then held with the pins flying.
export default ({ solo, js }) => {
  const play = (delay, seed) => js(`(async () => {
    const { chooseShot } = await import('./games/bowling/bot.js');
    const p = window.__rr.play, t = p.table;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let a = ${seed};
    const random = () => ((a = (a * 48271) % 2147483647) / 2147483647);
    const bowl = () => {
      const sim = t.sim;
      const up = sim.standing();
      const shot = chooseShot({ geo: sim.geo, tuning: t.tuning, standing: sim.pins.filter((q) => up.includes(q.id)), level: 'hard', random, balls: [0, 1, 2, 3, 4, 5], lane: '3d' });
      return t.roll(shot, 0);
    };
    const ready = async () => {
      for (let n = 0; n < 200 && !(t.phase === 'roll' && !t.sim.moving); n++) await sleep(100);
      await sleep(400);
    };
    for (let n = 0; n < 7; n++) {
      await ready();
      if (n >= 3 && t.sim.standing().length === 10) break;
      bowl();
      await sleep(600);
    }
    await ready();
    await sleep(2500);
    bowl();
    // hold the picture a moment after the ball reaches the pins
    const raf = window.requestAnimationFrame.bind(window);
    const t0 = performance.now();
    let hit = 0;
    await new Promise((done) => {
      const look = (now) => {
        if (!hit && t.sim.pins.some((q) => Math.hypot(q.vx, q.vy) > 1)) hit = performance.now();
        if ((hit && performance.now() - hit >= ${delay}) || performance.now() - t0 > 6000) {
          window.requestAnimationFrame = () => 0;
          done();
        } else raf(look);
      };
      raf(look);
    });
  })()`);
  const shot = (name, look, delay, seed) => ({ name, steps: [...solo('bowling', { look, style: 1 }), play(delay, seed)], at: [0] });
  return [shot('06-bowling', 0, 260, 7), shot('06-bowling-b', 2, 260, 7)];
};
