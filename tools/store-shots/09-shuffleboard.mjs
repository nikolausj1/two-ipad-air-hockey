// Shuffleboard, Overhead: "You" ahead, a later round with the table full of both colours and the
// last puck of yours on its way. Classic; -b is Cosmic. My shots are picked by the game's own
// computer player (bot.js) and fired with window.__rr.fire; Math.random is seeded.
export default (h, device) => {
  const seed = (n) => h.js(`(() => { let a = ${n}; Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })()`);
  const play = (level) => h.js(`(async () => {
    const bot = await import('/recroom/games/shuffleboard/bot.js'), nap = (ms) => new Promise((z) => setTimeout(z, ms));
    const r = () => window.__rr;
    const shoot = (level, noError) => r().fire(bot.chooseShot({ cfg: r().cfg, tuning: r().tuning, pucks: r().sim.pucks, seat: 0, match: r().match, level, noError }), 0);
    const fresh = () => r().match.left[0] === 4;
    // whole rounds of sharp shooting until you have some points and are ahead, and a new one has begun
    for (let i = 0; i < 240 && !(r().match.scores[0] >= 3 && r().match.scores[0] > r().match.scores[1] && fresh()); i++) { shoot('hard', true); await nap(500); }
    // your four shots of this round; the fourth is the one photographed
    for (let n = 0, i = 0; n < 4 && i < 200; i++) { if (shoot('${level}', false)) n++; if (n < 4) await nap(500); }
  })()`);
  const shot = (name, look, [n, level]) => ({ name, steps: [seed(n), ...h.solo('shuffleboard', { style: 0, look }), play(level)], at: [700] });
  // seed and level of your last round, picked per device by looking at the frames (the tables differ)
  const phone = device === 'iphone';
  return [shot('09-shuffleboard', 0, phone ? [3, 'easy'] : [5, 'medium']), shot('09-shuffleboard-b', 1, phone ? [8, 'medium'] : [17, 'medium'])];
};
