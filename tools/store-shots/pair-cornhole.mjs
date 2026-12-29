// Cornhole on two paired devices (tools/recroom-store-pair.mjs, game=cornhole): a later round, bags of
// both colours on the board (far screen) and one just thrown, still in the air. Bags are thrown with
// the game's own test throw (play.testThrow) from the device whose turn it is.
// The turn banner and help line are hidden for the picture.
export default async ({ a, b, sleep, both }) => {
  const DELAY = Number(process.env.CORN_DELAY || 420); // ms into the last throw
  await a.click('.chh-ready');
  await b.click('.chh-ready');
  await sleep(4000);
  const throws = [[1.45, 0], [1.32, 0.07], [1.5, -0.03], [1.38, -0.09], [1.34, 0.08], [1.47, -0.05], [1.3, 0.02], [1.42, -0.07]];
  let i = 0;
  const throwOn = (tab, extra = '') => tab.eval(`(() => {
    const [range, aim] = ${JSON.stringify(throws[i % 8])};
    if (!window.__rr.play.testThrow({ range, aim, spin: 0.8 })) return false;
    ${extra}
    return true;
  })()`);
  const next = async (extra) => {
    for (let n = 0; n < 150; n++) {
      for (const tab of [a, b]) if (await throwOn(tab, extra)) return i++, tab;
      await sleep(200);
    }
    throw new Error('nobody may throw');
  };
  const state = () => a.eval('(() => { const m = window.__rr.match; return [m.scores[0] + m.scores[1], m.round]; })()');
  // the first round, and more until somebody has points; then six bags of the next
  for (let n = 0; n < 8; n++) await next();
  for (let r = 0; r < 3 && !((await state())[0] > 0); r++) for (let n = 0; n < 8; n++) await next();
  await sleep(9000);
  for (let n = 0; n < 6; n++) await next();
  await sleep(7000);

  const arm = `(() => {
    const ch = new BroadcastChannel('rr-shot');
    window.__stop = () => { window.requestAnimationFrame = () => 0; window.__frozen = true; };
    window.__ch = ch;
    ch.onmessage = window.__stop;
    document.head.insertAdjacentHTML('beforeend', '<style>.chh-banner,.chh-hint{visibility:hidden}</style>');
    return true;
  })()`;
  await a.eval(arm);
  await b.eval(arm);
  const near = await next(`setTimeout(() => { window.__ch.postMessage(1); window.__stop(); }, ${DELAY});`);
  await sleep(DELAY + 500);
  console.log('cornhole held, near tab:', near === a ? 'a' : 'b', 'scores', await near.eval('JSON.stringify(window.__rr.match.scores)'));
  await both('final');
};
