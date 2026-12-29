// Pop-A-Shot on two paired devices (tools/recroom-store-pair.mjs, game=hoops): a race, side by side,
// both machines mid-game with a ball in the net and another on its way, and different scores.
// The coin and each player's first shot are the game's own coin call and a real flick; the rest are
// the machine's own shots (the door the computer player uses). Both pictures are then held.
export default async ({ a, b, sleep, flick, both }) => {
  // a first flick from the ball in the middle of the tray, so the line of help goes
  const first = async (tab) => {
    const [x, y] = await tab.eval(`(() => {
      const p = window.__rr.play;
      const at = p.sim.balls.map((q) => { const s = p.toScreen(q.x, q.y, q.z, {}); return [s.x / innerWidth, s.y / innerHeight]; });
      return at.sort((m, n) => Math.abs(m[0] - 0.5) - Math.abs(n[0] - 0.5))[0];
    })()`);
    await flick(tab, [x, y], [x - 0.01, y - 0.4], 110);
  };
  // `plan`: the power of each shot (1 goes in, more is a miss), `gap` ms apart
  const volley = (tab, plan, gap) => tab.eval(`(async () => {
    const { launch } = await import('./games/hoops/throw.js');
    const p = window.__rr.play, t = p.table, g = p.sim.geo;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const power of ${JSON.stringify(plan)}) {
      const list = [];
      p.sim.grabbable(list);
      if (list.length) {
        const shot = launch({ x: 0, y: g.ballR * 3, power, aim: 0 }, g, p.tuning);
        if (t.grab(list[0])) t.shoot(list[0], shot);
      }
      await sleep(${gap});
    }
  })()`);
  const hold = (tab) => tab.eval(`new Promise((done) => {
    const p = window.__rr.play, raf = window.requestAnimationFrame.bind(window), t0 = performance.now();
    const look = () => {
      const g = p.sim.geo;
      const inNet = p.sim.balls.some((q) => Math.abs(q.y - g.rimY) < 0.45 && q.z < g.rimZ - 0.04 && q.z > g.rimZ - 0.3);
      const above = p.sim.balls.some((q) => Math.abs(q.y - g.rimY) < 0.6 && q.z > g.rimZ + 0.1);
      if ((inNet && above) || performance.now() - t0 > 2500) {
        window.requestAnimationFrame = () => 0;
        done((inNet && above) ? 'held' : 'timed out');
      } else raf(look);
    };
    raf(look);
  })`);

  await a.eval('window.__rr.play.coin()');
  await sleep(600);
  await b.eval('window.__rr.play.coin()');
  for (let n = 0; n < 100 && (await a.eval('window.__rr.play.stage')) !== 'play'; n++) await sleep(100);
  await sleep(600);
  await Promise.all([first(a), first(b)]);
  await sleep(1200);
  await Promise.all([volley(a, [1, 1, 1, 1, 1, 1, 1, 1], 900), volley(b, [1, 1, 1.25, 1, 1, 1.25, 1, 1], 900)]);
  await sleep(1500);
  // the last three, one side a moment behind the other so the two pictures differ
  const side = async (tab, lag) => {
    await sleep(lag);
    await volley(tab, [1, 1, 1], 330);
    return hold(tab);
  };
  console.log('hoops hold:', (await Promise.all([side(a, 0), side(b, 150)])).join(', '));
  await both('final');
};
