// The designed App Store set, in order (Apple takes up to ten per device). `kind: 'pair'` lays two paired
// captures end to end as one long table (files from ../<device>-pairs/); 'single' and 'fan' use the
// one-device captures. A slide whose pictures are missing is left out, with a note.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export default (D, device, RAW) => {
  const P = (n) => `../${device}-pairs/${n}`;
  const pad = device === 'ipad';
  const L = pad ? { angle: 28, x: 64, y: 60, w: 46 } : { angle: 21, x: 62, y: 61, w: 41 };
  const R = { ...L, angle: -L.angle, x: 100 - L.x };
  const pair = (name, game, side, title, sub) => ({ name, kind: 'pair', near: P(game + '-near'), far: P(game + '-far'), title, sub, headAt: side === L ? 'top left' : 'top right', ...side });
  const all = [
    pair('01-two-devices-airhockey', 'airhockey', L, `One game.<br><b>Two ${D.nouns}.</b>`, 'Lay them end to end for one long table.'),
    pair('02-two-devices-bowling', 'bowling', R, `Bowl it <b>down the lane</b>`, `From your ${D.noun} to theirs.`),
    pair('03-two-devices-pingpong', 'pingpong', L, `Face off <b>across the table</b>`, 'A player at each end.'),
    pair('04-two-devices-skeeball', 'skeeball', R, `Roll it <b>up the ramp</b>`, 'Skee Ball, the full length of the machine.'),
    pair('05-two-devices-foosball', 'foosball', L, `<b>Foosball</b>, full length`, 'One thumb on each handle.'),
    pair('06-two-devices-shuffleboard', 'shuffleboard', R, `Slide it <b>across the seam</b>`, 'Shuffleboard on one long table.'),
    { name: '07-side-by-side-popashot', kind: 'fan', shots: [P('popashot-left'), P('popashot-right')], title: `Race <b>side by side</b>`, sub: 'Pop-A-Shot, both of you at once.', y: 61, w: pad ? 49 : 49, spread: pad ? 50 : 50, tilt: 3, drop: 0 },
    { name: '08-room', kind: 'single', shot: '02-room', title: `<b>Nine games</b> in one room`, sub: 'Walk up to any table and play.', y: 61 },
    { name: '09-one-device', kind: 'fan', shots: ['06-bowling', '05-popashot', '07-darts'], title: `Or play on <b>one ${D.noun}</b>`, sub: 'On your own, against the computer.', y: 60, w: pad ? 50 : 56, spread: 30 },
    { name: '10-scenes', kind: 'fan', shots: ['10-pingpong-b', '03-airhockey', '11-foosball'], title: `<b>Three scenes</b> for every game`, sub: 'Arcade, Retro and Cosmic.', y: 60, w: pad ? 50 : 56, spread: 30 },
    // Spares, past Apple's ten: swap one in by renaming.
    pair('extra-two-devices-darts', 'darts', L, `Step up to <b>the oche</b>`, 'The board on one screen, your throw on the other.'),
    pair('extra-two-devices-cornhole', 'cornhole', R, `Toss it <b>across the yard</b>`, 'Cornhole from one screen to the other.'),
  ];
  return all.filter((s) => {
    const files = s.kind === 'pair' ? [s.near, s.far] : s.kind === 'single' ? [s.shot] : s.shots;
    const missing = files.filter((f) => !existsSync(join(RAW, f + '.png')));
    if (missing.length) console.log('left out', s.name, '(missing', missing.join(', ') + ')');
    return !missing.length;
  });
};
