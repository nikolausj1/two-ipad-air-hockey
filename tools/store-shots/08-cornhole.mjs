// Cornhole, Near view: a later round, "You" ahead, bags of both colours on the board and one in
// the air. Beach; -b is Cosmic. My bags are thrown with the game's own test throw (play.testThrow)
// on my turns only; the computer throws its own. Math.random is seeded so a run plays alike.
export default (h) => {
  const seed = (n) => h.js(`(() => { let a = ${n}; Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })()`);
  // throws [range, aim] in turn; `calm` waits for the "Your throw" line to fade before the last one
  const throws = (list, calm = false) => h.js(`(async () => {
    const L = ${JSON.stringify(list)}, nap = (ms) => new Promise((z) => setTimeout(z, ms));
    const mine = async () => { while (window.__rr.match.turn !== 0) await nap(200); };
    for (let i = 0; i < L.length; i++) {
      await mine();
      if (${calm} && i === L.length - 1) await nap(4000);
      while (window.__rr.match.turn !== 0 || !window.__rr.play.testThrow({ range: L[i][0], aim: L[i][1], spin: 0.8 })) await nap(200);
      if (i < L.length - 1) await nap(600);
    }
  })()`);
  // whole rounds until the board's owner is ahead, so the score is not 0-0
  const lead = h.js(`(async () => {
    const L = [[1.45, 0], [1.32, 0.07], [1.5, -0.03], [1.38, -0.09]], nap = (ms) => new Promise((z) => setTimeout(z, ms));
    const m = () => window.__rr.match, ahead = () => m().scores[0] > m().scores[1];
    for (let i = 0; !ahead() && i < 20; ) {
      if (m().turn === 0 && window.__rr.play.testThrow({ range: L[i % 4][0], aim: L[i % 4][1], spin: 0.8 })) i++;
      await nap(400);
    }
  })()`);
  const shot = (name, look, n) => ({
    name,
    steps: [
      seed(n), ...h.solo('cornhole', { style: 0, look }), h.click('.chh-ready'), h.wait(3500),
      lead, h.wait(9000),
      throws([[1.34, 0.08], [1.47, -0.05], [1.3, 0.02]], true),
    ],
    at: [250],
  });
  return [shot('08-cornhole', 1, 11), shot('08-cornhole-b', 2, 23)];
};
