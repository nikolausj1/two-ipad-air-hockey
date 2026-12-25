// Foosball sound: recordings only for everything that knocks, rolls or drops. The owner turned down every
// code-made one, so a knock whose file has not come yet is not heard at all; nothing stands in for it.
//
// ALL OF THESE ARE STAND-INS (2026-12-24): no recording of a real foosball table has been picked yet. They are the
// nearest things in sounds/ (sounds/SOURCES.md says where each is from), chosen by what makes the sound: hard plastic
// on hard plastic for the ball on a man, a board for the walls, a soft thud for a rod's rubber bumper. None of them
// is one of the CC BY recordings, whose makers this game's menu does not name.
//
//   const sounds = createSounds(audio);            // audio = the shell's createAudio()
//   sounds.man(speed, vol);  sounds.kick(speed, vol);  sounds.wall(speed, vol);  sounds.post(speed, vol);
//   sounds.goal(speed);  sounds.stop(speed, vol);  sounds.serve();  sounds.chime('won' | 'lost' | 'any', look);
//   sounds.match('won' | 'lost', look);  sounds.warm();  sounds.quiet();
//
// Plays into audio.output, so the shell's sound setting and limiter apply. Nothing here throws. The two tunes are
// electronic and made by code, in Arcade and Cosmic only: a table in a basement has no loudspeaker.

import { createRecordings } from '../../recordings.js';

// `gain` is the loudness at full strength: at or under what the same file has in the game it was picked for.
const RECORDED = {
  man: { src: 'hockey/hit-retro', takes: 4, gain: 0.23 }, // the ball blocked, trapped or brushed by a man
  kick: { src: 'hockey/hit-arcade', takes: 5, gain: 0.55 }, // a man kicks it
  wall: { src: 'hockey/wall', takes: 4, gain: 0.189 },
  post: { src: 'hockey/clack', gain: 0.3 },
  drop: { src: 'bowling/knock', gain: 0.26 }, // into the goal box ...
  away: { src: 'skee/load', gain: 0.16 }, // ... and along the trough under the table
  stop: { src: 'darts/thud', takes: 6, gain: 0.26 }, // a rod's bumper against the cabinet
  serve: { src: 'skee/load', gain: 0.13 }, // the ball rolling in
};

// How strong each is, `least` to 1, goes by its event's speed from `slow` to `fast`, m/s; `bend`: how much higher the
// fastest one sounds than the slowest; `gap`: s before the same one may sound again.
const KINDS = {
  man: { slow: 0.15, fast: 5, least: 0.22, bend: 0.1, gap: 0.035 },
  kick: { slow: 0.5, fast: 7.5, least: 0.18, bend: 0.12, gap: 0.035 },
  wall: { slow: 0.15, fast: 6, least: 0.18, bend: 0.1, gap: 0.035 },
  post: { slow: 0.15, fast: 6, least: 0.3, bend: 0.06, gap: 0.05 },
  stop: { slow: 0.25, fast: 4, least: 0.15, bend: 0.06, gap: 0.07 },
};
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createSounds(audio) {
  const rec = createRecordings(audio, RECORDED);
  const last = {}; // kind -> context time it last sounded
  let notesUntil = 0;

  const output = () => (audio && audio.enabled !== false ? audio.output : null);

  function knock(name, speed, vol) {
    const o = output();
    if (!o || !(vol > 0.01)) return;
    const { slow, fast, least, bend, gap } = KINDS[name];
    const t = o.ctx.currentTime;
    if (t - (last[name] ?? -1) < gap) return;
    const p = clamp((speed - slow) / (fast - slow), 0, 1);
    if (rec.play(name, { share: vol * (least + (1 - least) * p), rate: 1 - bend / 2 + bend * p })) last[name] = t;
  }

  /** Notes [semitones over A4, start s, length s, level] on a small electronic bell. */
  function notes(list, vol, soft) {
    const o = output();
    if (!o) return;
    const { ctx, out } = o;
    const t0 = ctx.currentTime + 0.01;
    if (t0 < notesUntil) return;
    for (const [n, at, len, lev] of list) {
      notesUntil = Math.max(notesUntil, t0 + at);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.linearRampToValueAtTime(vol * lev, t0 + at + (soft ? 0.02 : 0.005));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      g.connect(out);
      let left = 0;
      for (const [k, a] of soft ? [[1, 1]] : [[1, 1], [2, 0.3], [4.02, 0.12]]) {
        const osc = ctx.createOscillator();
        osc.type = soft ? 'triangle' : 'sine';
        osc.frequency.value = 440 * 2 ** (n / 12) * k;
        const og = ctx.createGain();
        og.gain.value = a;
        osc.connect(og).connect(g);
        left++;
        osc.onended = () => --left || g.disconnect();
        osc.start(t0 + at);
        osc.stop(t0 + at + len + 0.02);
      }
    }
  }

  const safe = (fn) => (...a) => {
    try {
      fn(...a);
    } catch {
      /* no sound is no reason to stop a game */
    }
  };
  return {
    warm: safe(() => void output()),
    man: safe((speed = 1, vol = 1) => knock('man', speed, vol)),
    kick: safe((speed = 4, vol = 1) => knock('kick', speed, vol)),
    wall: safe((speed = 2, vol = 1) => knock('wall', speed, vol)),
    post: safe((speed = 2, vol = 1) => knock('post', speed, vol)),
    stop: safe((speed = 1, vol = 1) => knock('stop', speed, vol)),
    goal: safe((speed = 3) => {
      if (!output()) return;
      rec.play('drop', { share: 0.45 + 0.55 * clamp(speed / 6, 0, 1) });
      rec.play('away', { at: 0.16, secs: 0.9, fade: 0.4 });
    }),
    serve: safe(() => {
      if (output()) rec.play('serve', { secs: 0.7, rise: 0.05, fade: 0.35 });
    }),
    chime: safe((how, look) => {
      if (look === 1) return;
      if (how === 'lost') notes([[-5, 0, 0.22, 0.8], [-9, 0.13, 0.34, 0.8]], 0.17, true);
      else notes([[7, 0, 0.25, 0.8], [12, 0.09, 0.28, 0.9], [16, 0.18, 0.5, 1]], 0.17, false);
    }),
    match: safe((how, look) => {
      if (look === 1) return;
      if (how === 'lost') notes([[3, 0.5, 0.3, 0.8], [0, 0.7, 0.3, 0.8], [-5, 0.9, 0.7, 0.9]], 0.18, true);
      else notes([[3, 0.5, 0.35, 0.8], [7, 0.62, 0.35, 0.8], [10, 0.74, 0.35, 0.9], [15, 0.86, 1.1, 1], [10, 0.86, 1, 0.5]], 0.2, false);
    }),
    quiet: safe(() => rec.quiet()),
    dispose: safe(() => rec.dispose()),
  };
}
