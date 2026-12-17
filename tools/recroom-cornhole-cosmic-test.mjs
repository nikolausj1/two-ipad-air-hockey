// Headless test for the Cosmic scene's parts that are plain data: the scene names, the cosmic bag set
// (same slots as the other scenes, its own names and cloth), the breeze spot inside every frame the
// cameras make (clear of the board, the scoreboards and the corners), and the sound master level.
// Run: node tools/recroom-cornhole-cosmic-test.mjs        (exit 1 on a failure)
import { readFileSync } from 'node:fs';
import { LOOKS, LOOK_PLACE, BAG_STYLES, COSMIC_STYLES, COSMIC_LOOK, bagStyles, TUNING, yardGeometry } from '../public/recroom/games/cornhole/tuning.js';
import { PLACES, CLOTH } from '../public/recroom/games/cornhole/theme.js';
import { WIND_SPOT } from '../public/recroom/games/cornhole/placekit.js';
import { makeCamera, soloWorld, project } from '../public/recroom/games/cornhole/camera.js';

let fails = 0, checks = 0;
function check(ok, msg) {
  checks++;
  console.log((ok ? 'ok   ' : 'FAIL ') + msg);
  if (!ok) fails++;
}
const src = (f) => readFileSync(new URL('../public/recroom/games/cornhole/' + f, import.meta.url), 'utf8');

// ---- the names a player reads
check(LOOKS.join() === 'Backyard,Beach,Cosmic', 'C1 the scenes are Backyard, Beach, Cosmic');
check(LOOK_PLACE[COSMIC_LOOK] === 'arcade' && COSMIC_LOOK === 2, 'C2 the third scene is still index 2 and the place id "arcade" (saved values stay)');
check(PLACES.find((p) => p.id === 'arcade').name === 'Cosmic', 'C3 the place is named Cosmic');
{
  const text = ['theme.js', 'tuning.js', 'hud.js', 'play.js'].map(src).join('\n');
  const shown = [...text.matchAll(/(?:name|label|title|note|text):\s*'([^']*Blacklight[^']*)'/g)];
  check(shown.length === 0, 'C4 no player-facing string still says Blacklight');
}

// ---- the cosmic bag set
check(COSMIC_STYLES.length === BAG_STYLES.length, `C5 the cosmic set has as many bags as BAG_STYLES (${BAG_STYLES.length})`);
check(bagStyles(0) === BAG_STYLES && bagStyles(1) === BAG_STYLES && bagStyles(COSMIC_LOOK) === COSMIC_STYLES, 'C6 bagStyles(look): the cosmic set in Cosmic, the others elsewhere');
check(new Set(COSMIC_STYLES.map((s) => s.name)).size === COSMIC_STYLES.length && new Set(COSMIC_STYLES.map((s) => s.id)).size === COSMIC_STYLES.length, 'C7 cosmic names and ids are all different');
check(COSMIC_STYLES.every((s) => !BAG_STYLES.some((b) => b.name === s.name)), 'C8 no cosmic name repeats a yard bag name');
check(COSMIC_STYLES.every((s) => s.cosmic === true && CLOTH[s.colour] && CLOTH[s.colour].acc), 'C9 every cosmic style has its cloth (base, alt, accent)');
{
  const bag = src('bagmesh.js');
  check(COSMIC_STYLES.every((s) => bag.includes(`'${s.pattern}'`)), 'C10 every cosmic pattern is drawn by bagmesh.js');
}
{
  // every two bags differ clearly in hue (so two players can tell their bags apart, whatever slots they pick)
  const hue = (c) => {
    const [r, g, b] = c, m = Math.max(r, g, b), n = Math.min(r, g, b), d = m - n || 1e-9;
    let h = m === r ? ((g - b) / d) % 6 : m === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    return h < 0 ? h + 360 : h;
  };
  let worst = 360, pair = '';
  for (let i = 0; i < COSMIC_STYLES.length; i++) for (let j = i + 1; j < COSMIC_STYLES.length; j++) {
    const a = hue(CLOTH[COSMIC_STYLES[i].colour].base), b = hue(CLOTH[COSMIC_STYLES[j].colour].base);
    const d = Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    if (d < worst) { worst = d; pair = `${i}/${j}`; }
  }
  check(worst >= 25, `C11 any two cosmic cloths differ by 25 degrees of hue or more (closest ${pair}: ${worst.toFixed(0)})`);
  const bright = COSMIC_STYLES.every((s) => Math.max(...CLOTH[s.colour].base) >= 0.85);
  check(bright, 'C12 every cosmic cloth is a full-strength dye (so it fluoresces against the dark deck)');
}

// ---- the breeze spot, in the frame of every camera in use
const geo = yardGeometry(TUNING);
const cams = {
  'two iPads': { cam: makeCamera({ W: 820, H: 1180, G: 100 }, TUNING, 'duo'), W: 820, H: 1180 },
  'one iPad': { cam: makeCamera(soloWorld(1180), TUNING, 'solo'), W: 820, H: 1180 },
  'a tall phone': { cam: makeCamera(soloWorld(812, 375), TUNING, 'solo'), W: 375, H: 812 },
};
// heights of the pole's top in each place (props.js FLAG.h, beach.js FLAG.h, the arcade fan's pivot) and the cloth's reach
const flagH = Number(/const FLAG = \{[^}]*h: ([0-9.]+)/.exec(src('props.js'))[1]);
const beachH = Number(/const FLAG = \{[^}]*h: ([0-9.]+)/.exec(src('beach.js'))[1]);
check(/const FLAG = \{ x: WIND_SPOT\.x/.test(src('props.js')) && /const FLAG = \{ x: WIND_SPOT\.x/.test(src('beach.js')) && /y: WIND_SPOT.y/.test(src('props.js')) && /y: WIND_SPOT.y/.test(src('beach.js')) && /WIND_SPOT\.x/.test(src('arcade.js')), 'F1 the yard flag, the beach flag and the arcade fan all stand at WIND_SPOT');
check(WIND_SPOT.x < geo.boardX0 - 0.03 && WIND_SPOT.y > geo.boardY1, 'F2 the spot is to the left of the board and behind it, clear of the deck');
for (const [name, { cam, W, H }] of Object.entries(cams)) {
  const pts = [];
  for (const h of [0, flagH, beachH, 0.19]) pts.push(project(cam, WIND_SPOT.x, WIND_SPOT.y, h));
  const [lo, hi] = [Math.min(...pts.map((p) => p.v)), Math.max(...pts.map((p) => p.v))];
  const u = pts[0].u;
  const tip = project(cam, WIND_SPOT.x + 0.16, WIND_SPOT.y, flagH - 0.06);
  // in the two-iPad picture the far iPad shows v 0..H: the whole spot must be inside it, with room
  check(pts.every((p) => p.u > 20 && p.u < cam.W - 20) && lo > 15 && hi < cam.L - 15, `F3 ${name}: the pole, its top and the fan are inside the picture (u ${u.toFixed(0)}, v ${lo.toFixed(0)} to ${hi.toFixed(0)} of ${cam.L.toFixed(0)})`);
  check(tip.u > 0 && tip.u < cam.W, `F4 ${name}: a pennant blown to the right is inside the frame (tip u ${tip.u.toFixed(0)})`);
  // the board's back-left corner at the deck's top: the pole must be outside the board's footprint on screen, or above it
  const corner = project(cam, geo.boardX0, geo.boardY1, geo.boardZ1);
  const sideOfBoard = pts[0].u < corner.u - 10 || lo < corner.v - 5;
  check(sideOfBoard, `F5 ${name}: the pole is beside the board or above its back edge, not hidden behind it`);
}
{
  // the scoreboards sit at each player's own bottom-left corner. On the far iPad of two, that is the
  // picture's top right; on one iPad the strip is top-middle; on a phone the column is the left 66 px.
  const duo = cams['two iPads'].cam;
  const p = project(duo, WIND_SPOT.x, WIND_SPOT.y, 0);
  check(p.u < duo.W / 2, 'F6 two iPads: the spot is on the picture\'s left, away from the far iPad\'s bottom-left scoreboard (the picture\'s top right)');
  const solo = project(cams['one iPad'].cam, WIND_SPOT.x, WIND_SPOT.y, flagH);
  check(solo.u < 410 - 220 || solo.v > 110, 'F7 one iPad: the pole is clear of the top-middle strip');
  const tall = project(cams['a tall phone'].cam, WIND_SPOT.x, WIND_SPOT.y, 0);
  check(tall.u > 66 + 10, 'F8 a tall phone: the pole stands right of the 66 px scoreboard column');
}

// ---- sound: one master level, 30 percent under what it was
{
  const m = Number(/const MASTER = ([0-9.]+);/.exec(src('sounds.js'))[1]);
  check(Math.abs(m - 0.9 * 0.7) < 1e-9 && /input\.gain\.value = MASTER;/.test(src('sounds.js')), `A1 the one master level is ${m} (0.9 less 30 percent) and every sound goes through it`);
}

// ---- the breeze default: absent o.wind means on outdoors and off in Cosmic
check(/typeof o\.wind === 'boolean' \? o\.wind : authority && lookI !== COSMIC_LOOK/.test(src('play.js')), 'W1 an absent o.wind is on in Backyard and Beach and off in Cosmic (an explicit boolean wins)');

console.log(`${checks - fails} of ${checks} ok${fails ? `, ${fails} FAILED` : ''}`);
process.exit(fails ? 1 : 0);
