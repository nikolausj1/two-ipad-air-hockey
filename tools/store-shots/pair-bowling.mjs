// Bowling on two paired devices (tools/recroom-store-pair.mjs, game=bowling): a few frames on the
// score sheet, then a full rack being hit on the far screen. The balls are the computer player's own
// throws (bot.js chooseShot, seeded so they repeat) rolled through the table of the device whose turn
// it is, as a flick would be; both pictures are then held.
export default async ({ a, b, sleep, both }) => {
  const DELAY = Number(process.env.BOWL_DELAY || 170); // ms after the first pin moves
  let seed = Number(process.env.BOWL_SEED || 7);

  // the tab that may roll now: its device is the near end of the lane
  const roller = async () => {
    for (let n = 0; n < 200; n++) {
      for (const tab of [a, b]) {
        const ok = await tab.eval('(() => { const t = window.__rr.play.table; return t.canRoll(t.localSeat()) && !t.sim.moving && !t.spinning && !t.turnPending; })()');
        if (ok) return tab;
      }
      await sleep(200);
    }
    throw new Error('nobody may roll');
  };
  const roll = (tab) => {
    seed = (seed * 48271) % 2147483647;
    return tab.eval(`(async () => {
      const { chooseShot } = await import('./games/bowling/bot.js');
      const t = window.__rr.play.table, sim = t.sim, up = sim.standing();
      let n = ${seed};
      const random = () => ((n = (n * 48271) % 2147483647) / 2147483647);
      const shot = chooseShot({ geo: sim.geo, tuning: t.tuning, standing: sim.pins.filter((q) => up.includes(q.id)), level: 'hard', random, balls: [0, 1, 2, 3, 4, 5] });
      return !!t.roll(shot, t.localSeat());
    })()`);
  };

  let tab = await roller();
  for (let n = 0; n < 14; n++) {
    tab = await roller();
    const full = await tab.eval('window.__rr.play.table.sim.standing().length === 10');
    if (n >= 8 && full) break;
    await roll(tab);
    await sleep(1500);
  }
  tab = await roller();
  await sleep(5000); // banners and lines of help go by themselves

  const hold = `new Promise((done) => {
    const p = window.__rr.play, raf = window.requestAnimationFrame.bind(window), t0 = performance.now();
    let hit = 0;
    const look = () => {
      if (!hit && p.table.sim.pins.some((q) => Math.hypot(q.vx, q.vy) > 1)) hit = performance.now();
      if ((hit && performance.now() - hit >= ${DELAY}) || performance.now() - t0 > 7000) {
        window.requestAnimationFrame = () => 0;
        done(hit ? 'held' : 'timed out');
      } else raf(look);
    };
    raf(look);
  })`;
  const held = [a.eval(hold), b.eval(hold)];
  await roll(tab);
  console.log('bowling hold:', (await Promise.all(held)).join(', '));
  await both('final');
  console.log('near tab:', tab === a ? 'a' : 'b');
};
