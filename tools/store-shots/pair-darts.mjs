// Darts on two paired devices (tools/recroom-store-pair.mjs, game=darts, style=1): one visit each and two
// darts of the next in the board (far screen), the third in the thrower's hand (near screen). Darts are
// thrown with the game's own test throw (play.throwAt); the third is held with a real touch.
export default async ({ a, b, sleep, drag, both }) => {
  // the tab whose turn it is and whose table will take a dart
  const thrower = async () => {
    for (let n = 0; n < 150; n++) {
      for (const tab of [a, b]) {
        const ok = await tab.eval('(() => { const p = window.__rr.play, t = p.table; return p.match.turn === t.localSeat() && t.phase === "throw" && !t.turnPending && t.facing === p.match.turn && !t.spinning; })()');
        if (ok) return tab;
      }
      await sleep(200);
    }
    throw new Error('nobody may throw');
  };
  const dart = async (tab, bed, seed) => {
    for (let n = 0; n < 50 && !(await tab.eval(`window.__rr.play.throwAt('${bed}', ${seed})`)); n++) await sleep(200);
    await sleep(1500);
  };
  await sleep(3000);
  let t = await thrower();
  for (const [bed, s] of [['T20', 3], ['20', 11], ['T19', 7]]) await dart(t, bed, s);
  await sleep(4000);
  t = await thrower();
  for (const [bed, s] of [['19', 21], ['7', 5], ['T5', 13]]) await dart(t, bed, s);
  await sleep(4000);
  t = await thrower();
  await dart(t, 'T20', 4);
  await dart(t, 'BULL', 9);
  await sleep(2500);
  await drag(t, [[0.5, 0.75], [0.5, 0.73]], 200, true);
  await sleep(900);
  console.log('darts near tab:', t === a ? 'a' : 'b');
  await both('final');
};
