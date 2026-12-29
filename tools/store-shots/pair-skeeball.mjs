// Skee Ball on two paired devices (tools/recroom-store-pair.mjs, game=alley): both players have scored,
// and two balls are on the go, one in the air over the rings (far screen), one rolling up (near screen).
// The turn's device rolls through its table, as a flick would; both pictures are then held.
export default async ({ a, b, device, sleep, both }) => {
  // roll speeds (reference px/s) that land in 50, 40 and 30 on each screen size
  const V = device === 'iphone' ? { 50: 2250, 40: 2075, 30: 1850 } : { 50: 2525, 40: 2300, 30: 2000 };

  const roller = async () => {
    for (let n = 0; n < 100; n++) {
      for (const tab of [a, b]) {
        if (await tab.eval('(() => { const t = window.__rr.play.table; return !!(t.canRoll() || t.canPrep()); })()')) return tab;
      }
      await sleep(200);
    }
    throw new Error('nobody may roll');
  };
  const roll = (tab, pts) => tab.eval(`(async () => {
    const t = window.__rr.play.table;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    if (t.canPrep()) { t.coin(); await sleep(150); t.rack(9); await sleep(400); }
    for (let n = 0; n < 80 && !t.canRoll(); n++) await sleep(100);
    const g = t.sim.geo;
    return !!t.roll({ x: g.homeX, y: g.homeY, vx: 0, vy: -${V[pts]} * g.s });
  })()`);
  const still = async (tab) => {
    for (let n = 0; n < 80; n++) {
      if (!(await tab.eval('window.__rr.play.table.sim.moving'))) break;
      await sleep(100);
    }
    await sleep(500);
  };

  // the first player's nine balls, then five of the second player's
  const first = await roller();
  for (const p of [40, 30, 40, 50, 30, 40, 30, 40, 30]) {
    await roll(first, p);
    await still(first);
  }
  await sleep(4000);
  const second = await roller();
  for (const p of [50, 40, 50, 40, 50]) {
    await roll(second, p);
    await still(second);
  }
  await sleep(2500);

  // hold each picture once one ball is over the board and another is on its way up the near half
  const hold = `new Promise((done) => {
    const p = window.__rr.play, raf = window.requestAnimationFrame.bind(window), t0 = performance.now();
    const look = () => {
      const s = p.table.sim, g = s.geo;
      const over = s.balls.some((q) => q.st === 2 && q.t > 0.12);
      const coming = s.balls.some((q) => q.st === 1 && q.y > g.H + g.G + g.r && q.y < g.H + g.G + 0.6 * g.H);
      if ((over && coming) || performance.now() - t0 > 5000) {
        window.requestAnimationFrame = () => 0;
        done((over && coming) ? 'held' : 'timed out ' + over + ' ' + coming);
      } else raf(look);
    };
    raf(look);
  })`;
  const held = [a.eval(hold), b.eval(hold)];
  await roll(second, 50);
  await sleep(Number(process.env.SKEE_GAP || 420));
  await roll(second, 40);
  console.log('skee hold:', (await Promise.all(held)).join(', '));
  await both('final');
  console.log('near tab:', second === a ? 'a' : 'b');
};
