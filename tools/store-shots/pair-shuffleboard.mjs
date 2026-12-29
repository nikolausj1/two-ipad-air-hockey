// Shuffleboard on two paired devices (tools/recroom-store-pair.mjs, game=shuffleboard): a later round,
// pucks of both colours in the far screen's scoring zones and the last one caught as it crosses the seam.
// Both players' shots are the game's own computer player (bot.js), fired from the device whose turn it is.
// The turn line ("Your shot" and the like) is hidden for the picture.
export default async ({ a, b, device, sleep, both }) => {
  const seed = (n) => `(() => { let a = ${n}; Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return true; })()`;
  const N = Number(process.env.SEED || (device === 'iphone' ? 11 : 5));
  await a.eval(seed(N));
  await b.eval(seed(N + 100));
  const shoot = (tab, seat) => tab.eval(`(async () => {
    const bot = await import('/recroom/games/shuffleboard/bot.js'), r = window.__rr;
    if (r.match.over) return false;
    return !!r.fire(bot.chooseShot({ cfg: r.cfg, tuning: r.tuning, pucks: r.sim.pucks, seat: ${seat}, match: r.match, level: 'medium' }));
  })()`);
  const next = async () => {
    for (let n = 0; n < 150; n++) {
      if (await shoot(a, 0)) return a;
      if (await shoot(b, 1)) return b;
      await sleep(200);
    }
    throw new Error('nobody may shoot');
  };
  // whole rounds until somebody has points, then seven shots of the next; the eighth is photographed
  const state = () => a.eval('(() => { const m = window.__rr.match; return [m.scores[0] + m.scores[1], m.left[0] + m.left[1]]; })()');
  for (let n = 0; n < 48; n++) {
    const [score, left] = await state();
    if (score > 0 && left === 8) break;
    await next();
  }
  for (let n = 0; n < 7; n++) await next();
  // wait for that shot to come to rest and the turn to pass
  await sleep(6000);

  // the next shot is held as it reaches the seam: each tab stops drawing on the word of the shooter's
  const arm = `(() => {
    const ch = new BroadcastChannel('rr-shot');
    const stop = () => { window.requestAnimationFrame = () => 0; window.__frozen = true; };
    ch.onmessage = stop;
    document.head.insertAdjacentHTML('beforeend', '<style>.hud-msg{visibility:hidden}</style>');
    setInterval(() => {
      const g = window.__rr.sim.geo;
      if (window.__frozen || !window.__armed) return;
      if (window.__rr.sim.pucks.some((p) => p.vy < -g.H * 0.15 && p.y < g.H + g.G + 2 * g.r && p.y > g.H - g.r)) { ch.postMessage(1); stop(); }
    }, 3);
    return true;
  })()`;
  await a.eval(arm);
  await b.eval(arm);
  const near = await next();
  await near.eval('window.__armed = true');
  for (let n = 0; n < 100 && !(await near.eval('!!window.__frozen')); n++) await sleep(50);
  console.log('shuffleboard held:', await near.eval('!!window.__frozen'), 'near tab:', near === a ? 'a' : 'b');
  console.log(await near.eval('JSON.stringify({ s: window.__rr.match.scores, p: window.__rr.sim.pucks.map((p) => [p.owner, Math.round(p.x), Math.round(p.y), Math.round(p.vy)]) })'));
  await sleep(200);
  await both('final');
};
