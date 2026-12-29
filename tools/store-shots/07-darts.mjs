// Darts, Pub, First person: two darts in the board (treble 20 and the bull), the third in hand,
// after one visit each, so the score is well under 501. The darts are thrown with the game's own
// test throw (play.throwAt), then a real touch holds the third.
// -b: Cosmic, Overhead, two darts in the board and the third on its way.
export default (h) => {
  const dart = (bed, seed) => [h.js(`window.__rr.play.throwAt('${bed}', ${seed})`), h.wait(1400)];
  // until the computer has had its visit and the board is this player's again
  const myTurn = h.js(`(async () => { for (;;) { const r = window.__rr; if (r.match.turn === 0 && r.play.table.phase === 'throw') break; await new Promise((z) => setTimeout(z, 200)); } })()`);
  return [
    {
      name: '07-darts',
      steps: [
        ...h.solo('darts', { style: 1, look: 0 }),
        ...dart('T20', 3), ...dart('T20', 11), ...dart('T19', 7),
        h.wait(3000), myTurn, h.wait(1200),
        ...dart('T20', 4), ...dart('BULL', 9),
        h.drag([[0.5, 0.82], [0.5, 0.8]], 200, true),
      ],
      at: [800],
    },
    {
      name: '07-darts-b',
      steps: [...h.solo('darts', { style: 0, look: 2 }), ...dart('T20', 3), ...dart('20', 5), h.js(`window.__rr.play.throwAt('BULL', 7)`)],
      at: [150],
    },
  ];
};
