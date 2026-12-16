# Rec Room, game six: Pop-A-Shot ("hoops"). Interface contract

Requirements: `docs/rec-room/PRD-popashot.md`. The room, pairing and tickets:
`docs/rec-room/CONTRACT.md`. The sister game built just before this one, with
the same 3D approach: `docs/rec-room/CONTRACT-cornhole.md`. This file fixes the
names and shapes the separately written files share. If something here turns
out wrong, say so in your report; do not quietly change a shared name.

**Scope of this file so far: M1, one machine on one iPad** (PRD section 9).
Sections for M2 (two iPads at once) and M3 are added when M1 is checked.

**The layout across two iPads (PRD 2.1) is settled.** On 2026-12-15 the owner
picked **A, "Side by side, hoop just past the seam"** from the four mockups at
`public/recroom/dev/hoops-layout.html`: two narrow machines side by side, head
to toe, each half the table's width and the full length of both iPads; your
ramp and balls at your end of your iPad, your hoop and backboard on the other
iPad just past the seam, upright for you. Nothing in M1 depends on it.

## 0. What the lead decided on top of the PRD

- **Real-time 3D** (CONTRACT.md 34.6): the machine, the balls, the rim and the
  net are drawn with hand-written WebGL2 (`public/recroom/gl/kit.js`, shared
  with cornhole). The balls are rigid spheres in a deterministic 3D sim.
- **One sim per machine.** Each player's machine is its own sim, because the
  machines never touch. On two iPads each device will run its own machine live
  and a delayed copy of the other's from tick-stamped shots (as Skee Ball
  does, CONTRACT-alley.md section 11). So the sim must be exactly repeatable
  from `(state, the shots and grabs with their ticks)`, and every input to it
  carries the tick it happens on.
- **The machine is squeezed** front to back (0.85 m from rail to backboard) so
  the hoop is big on an iPad. Ball, rim and backboard are real mini-ball sizes.
  Gravity is tunable and lower than real so the short shot still hangs.
- **The clock is counted in sim ticks**, never in wall time, so both iPads
  agree on what beat the horn. A ball in the air at the horn counts if it goes
  in (PRD 4.1 step 4).
- **The name** is spelled only in `games/hoops/name.js` (PRD 2.2). Everything
  else says "hoops". The marquee uses the room's own lettering.

## Rules for everyone

As CONTRACT-cornhole.md "Rules for everyone", with these changes: the only
file that may contain the game's trademarked name is `name.js`; tests scan for
it. Ports for looking at your own drawing: HV 8201, HC 8202, HP 8203.

## Files

| File | Owner |
|---|---|
| `games/hoops/tuning.js`, `camera.js`, `name.js` | lead (written: read them) |
| `games/hoops/sim.js`, `tools/recroom-hoops-test.mjs` | package HA |
| `games/hoops/rules.js`, `games/hoops/throw.js`, `tools/recroom-hoops-rules-test.mjs` | package HR |
| `games/hoops/view.js`, `machine.js`, `ballart.js`, `net.js`, `theme.js`, `dev/hoops-art.html`, `dev/hoops-art.js` | package HV (after `gl/kit.js` exists) |
| `games/hoops/sounds.js`, `dev/hoops-sounds.html`, `dev/hoops-sounds.js`, `tools/recroom-hoops-sound-check.mjs` | package HC |
| `games/hoops/play.js`, `dev/hoops.html` | package HP (after HA, HR, HV, HC) |
| `main.js`, `lobby.js` wiring, README, this contract | lead |

All paths are under `public/recroom/` unless they start with `tools/` or `docs/`.

## 1. Frames and units

- **Machine frame** (metres, seconds): `x` to the shooter's right, `y` forward
  from the front rail (`y = 0`) toward the backboard, `z` up from the tray's
  floor. The sim, the throw and the bot work only here. Each machine has its
  own frame.
- **Picture**: `u` across `0..W`, `v` down `0..L`, the shooter at `v = L`.
  `camera.js` maps machine to picture and back. On one iPad the picture is one
  screen.
- A **tick** is one sim step of `DT = 1 / 120` s. Times between modules are
  milliseconds on the `performance.now()` clock unless a name ends in `S` or
  `Tick`.

## 2. `tuning.js` (lead, written)

`REF_W, REF_H, MACHINE, TUNING, TUNING_META, sanitizeTuning(obj),
machineGeometry() -> geo, floorZ(geo, y), SIDES, LEVELS`. Read the file: every
number has a comment. `geo` is `MACHINE` plus `rampSlope`, the ramp's unit
normal `(0, rampNy, rampNz)` and `netZ` (the net's bottom). A package that
needs a new tuning number adds nothing to this file: it lists the key,
default, range and label in its report and uses `num(tuning.key, default)`
meanwhile.

The machine: a level **tray** at the front (`y` 0 to `trayLen`) behind a front
**rail** (`railZ` high) where the balls wait; a **ramp** rising from the tray
to the back wall; side **walls** of netting at `x = ±halfW` up to `wallZ`, a
net roof at `wallZ`, a back wall at `y = backY`; the **backboard**, a
rectangle on the back wall's face (`|x| <= boardHalfW`, `boardZ0..boardZ1`);
the **rim**, a level ring of radius `rimR` (to the tube's middle, tube radius
`rimTube`) centred at `(0, rimY, rimZ)`, held to the backboard by a short
bracket; the **net** hanging `netLen` below the rim; the **gate**, a bar
across the ramp at `gateY` that holds the balls up the ramp until it drops.

## 3. `camera.js` (lead, written)

The same camera object and picture maths as cornhole's (`project`, `unproject`,
`scaleAt`, `pictureMatrix`, `screenMatrix`, `mul4` are re-exported from
`../cornhole/camera.js`), with its own `soloWorld(h)` and `makeCamera(cfg,
tuning, 'solo')`. With the defaults on an 820 × 1180 picture the tray is about
64% of the width at the bottom, the backboard about half the width near the
top, and the rim about 160 px across.

## 4. `sim.js` (package HA)

Pure and deterministic: no DOM, no `Math.random`, no `Date`, no trig in the
step; only `+ - * /` and `Math.sqrt`, in a fixed order.

```js
export const DT = 1 / 120;
export const ST = { GATE: 0, FREE: 1, HELD: 2, LOST: 3 };
export function createSim(tuning) -> sim
```

| Member | Meaning |
|---|---|
| `geo` | `machineGeometry()` |
| `balls` | live array of `MACHINE.balls` balls, read only for callers: `{ id, st, x, y, z, vx, vy, vz, wx, wy, wz, shot, rimHits, boardHits, scored, lostS }`. `shot`: 0, or the tick it was last shot at while that shot is still "live" (section 4.2). |
| `tick` | integer count of steps taken |
| `gateOpen` | false at the start: the balls sit up the ramp behind the gate |
| `openGate()` | the gate drops; the balls roll down to the tray |
| `reset()` | all balls back behind a closed gate, tick kept |
| `grab(id)` | a `FREE` ball that is resting or rolling in the tray region (`y < trayLen + ballR`, slow) becomes `HELD` (out of the physics, it is in the hand). Returns false otherwise. |
| `drop(id, x, y)` | a `HELD` ball is set back down in the tray at rest (`FREE`), nudged out of any overlap |
| `shoot(id, shot)` | a `HELD` ball flies: `shot = { x, y, z, vx, vy, vz, wx, wy, wz }`. Sets `ball.shot = tick`. Returns false when the ball is not `HELD`. |
| `grabbable(out?)` | ids of the balls `grab` would take now |
| `step()` | advance by `DT`; returns an array of events, valid until the next call |
| `getState()` / `setState(s)` | plain JSON, enough to carry on bit for bit |

### 4.1 The model

- A ball is a rigid sphere (`ballR`, hollow-ball inertia `2/3 m r²`) with
  velocity and spin. Gravity `tuning.gravity`.
- Contacts are impulses with restitution and Coulomb friction at the contact
  point, so spin and slide trade (a ball rolls down the ramp, backspin deadens
  a rim hit): **rim** (the nearest point of the ring: restitution `rimBounce`;
  the ball can sit, rattle round and fall either way), the rim's bracket (a
  short box or segment from the rim's back to the board), **backboard**
  (`boardBounce`), the back wall elsewhere, side walls, roof, ramp, tray
  floor, front rail (`rampBounce`), and **ball on ball** (`ballBounce`), in
  the air and in the tray.
- No tunnelling at any speed a flick can make (substep; the fastest shot is
  about 9 m/s). No ball ever leaves the tray through the rail's foot, sinks
  into the ramp, or sticks in a corner: every ball always ends at rest in the
  tray, behind the rail.
- **The net** is not a collider. While a ball's centre is below the rim plane
  and above `netZ` and inside the rim's circle (in plan), its horizontal
  velocity is damped hard and its fall is slowed by `tuning.netDrag`, so a
  made basket drops nearly straight down out of the net.
- The ramp's pull is gravity along the slope times `tuning.returnSpeed`.
  `tuning.rollDrag` slows a rolling ball a little.
- **The front is open** above the rail. A ball whose centre passes `y < -0.15`
  or leaves the cage any other way becomes `LOST`: after `tuning.lostBallS` it
  comes back at the top of the ramp, at rest (`FREE`).
- With the gate closed, the balls rest against it up the ramp. `openGate()`
  lets them roll.
- Speed: one `step()` with four balls costs well under 0.3 ms on a desktop
  (two machines run on each iPad, one of them possibly catching up).

### 4.2 Scoring a shot

A ball is **live** from `shoot` until its shot is decided. The shot is decided
when either:

- **score**: the ball's centre goes down through the rim's plane inside the
  ring (plan distance from the rim's axis less than `rimR - rimTube`), having
  been above the plane since the shot, and then leaves the bottom of the net
  (below `netZ`) still inside the ring's plan circle. A ball that comes up
  through the hoop from below, or that dips in and pops back out above the rim,
  has not scored.
- **miss**: the ball touches the ramp or the tray floor, or becomes `LOST`,
  without having scored.

Then `ball.shot = 0`. `swish`: no rim and no backboard contact since the shot.
`bank`: it touched the backboard before going in.

### 4.3 Events from `step()`

`{ type: 'rim', id, speed }` and `{ type: 'board', id, speed }` (each contact
harder than about 0.3 m/s, at most one per ball per 50 ms); `{ type: 'bounce',
id, on: 'ramp' | 'wall' | 'rail' | 'ball' | 'roof', speed }` (the same limits);
`{ type: 'net', id, speed }` (the ball enters the net from above);
`{ type: 'score', id, shotTick, swish, bank }`; `{ type: 'miss', id, shotTick }`;
`{ type: 'lost', id }`; `{ type: 'back', id }` (a lost ball returned);
`{ type: 'tray', id }` (a ball has come to rest in the tray and can be grabbed).

### 4.4 The test (`tools/recroom-hoops-test.mjs`)

Determinism (two sims fed the same grabs and shots at the same ticks:
`JSON.stringify(getState())` equal every 30th step and at the end, with four
balls in rapid fire); `setState(getState())` mid-flight carries on identically;
opening the gate brings four balls to rest in the tray within 4 s, none
overlapping; a perfect shot (use `launch()` from `throw.js` if it exists, else
build it from the formula in section 6) swishes; a shot a little long banks in
off the board; a shot on the front rim rattles and the outcome is one of in or
out with a `rim` event; too soft falls short onto the ramp (a `miss`); too hard
hits the backboard high or the roof and comes back (a `miss`); a ball pushed up
through the hoop from below does not score; a wild shot out of the front is
`lost` and comes `back`; every shot ball returns to rest in the tray (a `tray`
event) within 6 s of a normal miss; 2,000 random shots in rapid fire leave no
ball outside the machine, inside a wall, or sunk in the ramp, and no ball
unaccounted for; **the make window**: sweep launch speed and aim around the
perfect shot and print the fraction that score (the lead wants the window to be
about ±4% in speed and ±3 degrees in aim: a real rim, not a forgiving one, but
makeable); timing.

## 5. `rules.js` (package HR)

One player's round on one machine, counted in ticks. Pure.

```js
export function createRound({ tuning, overtime = false } = {}) -> round
```

`round`: `phase` (`'idle'`, `'countdown'`, `'play'`, `'done'`), `startTick`
(the tick the clock starts, set by `arm(tick)`), `endTick`, `score`, `baskets`,
`shots`, `streak` (current run of baskets), `bestStreak`, `lit` (the rim is
lit: `streak >= streakAt`), `swishes`, `banks`, `lastPoints`, and

- `arm(startTick)`: phase `'countdown'`; the clock will start at `startTick`
  (the caller adds the countdown: `countdownS * 120` ticks from now).
- `onTick(tick)`: moves `'countdown'` to `'play'` at `startTick` and `'play'`
  to `'done'` at `endTick` (`startTick + roundS * 120`, or `overtimeS` for an
  overtime round). Returns `'start'`, `'end'` or `null` on the tick it changes.
- `timeLeftS(tick)`: seconds left, for the clock (the whole `roundS` before the
  start, 0 after the end). `hot(tick)`: inside the last `hotS` seconds.
- `canShoot(tick)`: phase `'play'` (a ball in the hand at the horn is too late).
- `onShot(tick)`: counts a shot. Returns false (and counts nothing) unless
  `canShoot(tick)`.
- `onScore({ shotTick, swish, bank }, tick)`: a basket counts when its
  `shotTick` is inside `[startTick, endTick)`, even if it drops after the
  horn. Points: `hotBasket` when the **shot** was made in the hot seconds,
  else `basket`; plus `streakBonus` when the rim was lit before this basket.
  Then `streak += 1`. Returns `{ points, hot, lit, streak }`, or `null` when
  it does not count.
- `onMiss({ shotTick })`: `streak = 0` (and the rim goes out) when that shot
  counted as a shot of this round.
- `settled(tick, liveShots)`: true once the round is `'done'` and no live shot
  remains (`liveShots === 0`) or 4 s have passed since `endTick`: the score is
  final.
- `stats()` -> `{ score, baskets, shots, bestStreak, swishes, banks }`.
- `getState()` / `setState(s)`.

```js
export function createMatch({ players = 1, tuning } = {}) -> match
```

`match`: `players`, `rounds: [round, ...]` (one per player), `overtimes` (how
many have been played), `over`, `winner` (seat, or `null` alone), `scores()`,
`arm(startTick)` (every round), `onTick(tick)`, `decide(tick, liveShots: [n, ...])`
-> `null` while any round is not settled, else `{ over: true, winner }` or
`{ overtime: true }` (a tie with two players: the caller arms new overtime
rounds with `nextOvertime(startTick)`, which keeps the scores and plays
`overtimeS` more), `getState()` / `setState(s)`. Solo best score is the
runner's business.

Test (`tools/recroom-hoops-rules-test.mjs`): the clock in ticks; 2 points,
then 3 for shots made in the last 10 seconds; a shot made before the horn that
drops after it counts and one made after does not; three in a row lights the
rim and the fourth is worth one more; a miss puts it out; overtime on a tie,
repeated; `settled`; state round trip.

## 6. `throw.js` (package HR)

The flick in picture px in, a shot for `sim.shoot` out. Pure. Follow
`games/cornhole/throw.js` (the same lead wrote both contracts; read it if it
exists, else `games/bowling/throw.js`).

```js
export function perfectSpeed(geo, tuning, x, y) -> metres per second
export function launch(t, geo, tuning) -> shot
// t: { x, y, power, aim }
//   x, y   where the ball leaves the hand (metres; z is geo.handZ)
//   power  1 is the perfect shot from there: launch speed = power * perfectSpeed
//   aim    sideways slope: dx per dy, added to the line from the hand to the rim's centre
// shot: { x, y, z, vx, vy, vz, wx, wy, wz }
export function createThrow({ cam, geo, tuning, onHold, onShot, onLift, onCancel }) -> thrower
```

`perfectSpeed`: the speed at loft `tuning.loftDeg`, toward the rim's centre,
for which a point leaving `(x, y, handZ)` passes through the rim's centre on
the way down: with `R` the level distance to the rim's centre and `h = rimZ -
handZ`, `v² = g R² / (2 cos²φ (R tanφ - h))`. `launch`: the direction is the
level line from the hand to the rim's centre, turned by `aim`; speed `power *
perfectSpeed`; backspin `tuning.spinBack` about the level axis across the
throw (the top of the ball turns back toward the shooter).

`createThrow`: `down(u, v, tMs)`, `move`, `up(tMs)`, `cancel()`, `enabled`,
`held`, `setCamera(cam, geo, tuning)`. While held, `onHold(x, y, z)` gives the
ball's place under the finger (`unproject(cam, u, v, handZ)`, clamped to
`|x| <= halfW - ballR`, `ballR <= y <= holdMaxY`). On `up`: release velocity
over the last `flickWindowMs` in picture px/s; `sp = |vel| / cam.L *
flickGain` in screen heights per second; slower than `minShotSpeed`, or not
moving up the picture: `onLift(x, y)`. Otherwise `power = (sp / powerSpeed) ^
powerCurve`, clamped to `0.4 .. 1.9`; `aim = aimGain * (du / -dv)` of the
release direction, clamped to ±0.6; `onShot(launch(...))`. There is no foul
line and no spin from the finger.

Test (in the rules test file): `powerSpeed` straight up the picture gives
`power` 1 and a shot whose path passes through the rim's centre (integrate it);
faster is longer; a sideways flick aims that way; a slow lift is `onLift`;
holds clamp.

## 7. The view (package HV): WebGL2 with `gl/kit.js`

```js
export function createView({ canvas, tuning, side = 0 }) -> view
view.resize(cw, ch, dpr)
view.setScene(geo, cam)
view.draw(model, now)
view.pick(model, sx, sy)        // screen px -> a ball id under the finger (a grabbable one), or -1
view.dispose()
```

`model` (built by the runner each frame):

```js
{
  lane,                 // lane.js lane (use screenMatrix(lane, cw, ch))
  balls: sim.balls,     // x, y, z and spin read directly
  spinAngles,           // optional Float32Array(4 * balls): each ball's orientation quaternion, kept by the runner
  held: { id, x, y, z } | null,
  side: 0 | 1,          // red or blue machine
  score, timeLeftS, hot, lit,   // LED score and clock on the cabinet, hot lights, the lit rim
  phase,                // 'attract' | 'coin' | 'countdown' | 'play' | 'done'
  countdown,            // 3, 2, 1 or 0
  gate01,               // 0 closed .. 1 dropped
  netKick: [{ id, x, y, z, vx, vy, vz }],   // balls inside the net now, for the net's motion
  flashScore01,         // a pulse after a basket
  otherScore,           // the other player's score for the small second readout, or null
  timeS, reducedMotion,
}
```

What it must look like (PRD section 6): a 1990s arcade hoop machine seen from
where the shooter stands. A scuffed orange ball with pebbled rubber and black
seams that visibly spin; a steel rim with chipped orange paint; a white nylon
net that swings and ripples when a ball goes through (`net.js`: a cheap
position-based net of a few dozen points, driven by `netKick`; it is cosmetic
and never feeds back into the sim); a backboard with a printed target square
and edge wear; a wood or rubber ramp with ball scuffs; black netting on the
cage sides (drawn so it does not hide the play); cabinet sides, rails and trim
in the machine's colour (red or blue); above the backboard a marquee with big
red LED seven-segment digits for the score and the clock (drawn in 3D on the
cabinet, lit, glowing a little); lights that chase round the marquee in the
hot seconds; the rim glowing when `lit`; the ball gate as a real bar. Arcade
lighting: dim room, a warm lamp over the playfield, coloured glow from the
marquee. One shadow map; each ball's shadow on the ramp and backboard. It must
sit well next to Skee Ball's machine (`games/alley/view.js`, look at
`dev/alley-art.html`) and differ from the walnut bar.

60 fps on an iPad at dpr 2 with two machines' worth of balls. `machine.js`
builds the cabinet's meshes and textures, `ballart.js` the ball's texture,
`theme.js` the palette and the HUD's fonts and colours. `dev/hoops-art.html`:
the style page: the machine at 820 × 1180, red and blue, the ball close up, a
ball in the net, the lit rim, the hot lights, a replay of a made shot and a
rattle-out through the real sim when `sim.js` exists, fps shown.

## 8. `sounds.js` (package HC)

```js
export function createHoopsSounds(audio) -> sounds   // plays into audio.output, as games/bowling/sounds.js
sounds.grab()                 // a hand on a rubber ball
sounds.shot(power01)          // a soft whoosh off the fingers
sounds.rim(speed01)           // the steel rim: a ringing clank with a rattle when hit again quickly
sounds.board(speed01)         // the backboard: a flat hollow thunk
sounds.swish()                // nylon: the ball through the net, clean
sounds.net(speed01)           // the ball into the net after touching the rim (shorter, duller)
sounds.bounce(speed01, on)    // 'ramp' | 'wall' | 'rail' | 'ball' | 'roof': rubber on wood, on netting, on steel, on rubber
sounds.roll(speed01)          // call each frame while balls roll down the ramp; 0 stops it
sounds.score(points, lit)     // the machine's electronic score blip, higher for 3, a flourish when the rim is lit
sounds.coin()                 // a coin dropping through the mech
sounds.gate()                 // the ball gate dropping, then the balls rumbling down
sounds.countdown(n)           // 3, 2, 1 beeps
sounds.buzzer()               // the start buzzer
sounds.tick()                 // the clock's beep in the last 5 seconds
sounds.horn()                 // the long horn at 0:00
sounds.hot()                  // the lights going hot at 10 seconds
sounds.streak(on)             // the rim lighting, or going out
sounds.win() / sounds.lose()  // after the horn
sounds.arcade(on)             // a quiet arcade room bed, looping
sounds.dispose()
```

Synthesised (no files), baked once where cheaper, never throwing, silent while
sound is off or locked. `dev/hoops-sounds.html` auditions each, and lists as
text what a recorded CC0 replacement for each would need to be.
`tools/recroom-hoops-sound-check.mjs`: loads under node with a fake `audio`,
every call safe with `audio.output` null.

## 9. `play.js` (package HP) and the shell (lead)

`games/hoops/play.js` exports `createPlay(o)` with the members the other
runners have (see CONTRACT-cornhole.md section 13). In M1 it runs one machine
on one iPad: attract, coin, gate, countdown, a 40-second round, the result
with tickets, the best score saved on the device, and the Tuning panel.
`dev/hoops.html` starts it full screen without the lobby, for checking before
the game is on the picker. Details are in the HP brief.

## 10. Tickets

`payout('hoops', { score, baskets, bestStreak, won })`: 1 per 6 points
("7 for 42 points"), 1 per 5 baskets ("3 for 15 baskets"), 3 for a streak of 5
or more and 6 for 10 or more ("3 for a hot streak"), 3 for the win. Rates in
`RATES.hoops`. The paper: a new `PAPERS.yellow` (a pale yellow ticket) and
`PAPER_OF.hoops = 'yellow'`. The rates are the builder's proposal; the owner
has not judged them.

## 11. As built: tall screens and the machine's front (worker H, 2026-12-16; CONTRACT.md 38.2, 38.3)

**Tall screens (38.2).** `soloWorld(h, w)` takes the screen's width: on a screen taller than
820 : 1180 the picture *is* the screen (W = w, L = h); otherwise, or without `w`, it is the old
820 : 1180 picture. `tallness(cfg)` is 0 at 820 : 1180 and wider and rises to 1 at a 9 : 19.5 phone
(`TALL_ASPECT` 2.16). `makeCamera` blends pitch, distance, rail and board-top fractions from the
`solo*` tuning to new `soloTall*` keys by tallness (pitch 25°, distance 1.0 m, rail 0.95, board top
0.28: the cabinet fills the width, the balls sit at the bottom edge, the hoop is just above the
middle, the LED panel and the marquee read at the top). At tallness 0 the numbers are bit for bit
the old camera (tested). The camera also carries `flickScale` (1 → `soloTallFlick` 1.4), and
`throw.js` divides the finger's speed in screen heights per second by it, so the perfect flick
on a phone is ≈ 2,620 to 2,720 px/s, the same as the iPad's 2,714. The phone and iPad sliders are
separate in the Tuning panel. The sim, the input log and the make window are untouched (the window
in launch power is the same; in finger speed it is the same share on both).

**The result is the machine's front (38.3).** New files: `front.js` (the front's layout in machine
metres, `FRONT`; the seeded wear masks, brushed steel, button labels and the 5 × 7 dot font;
`displayText` / `displayBits` / `paintDisplay`; `frontPose`, the camera on the front for any
screen, and `glideCamera`) and `result.js` (the DOM: two transparent `<button>`s, "Play again" and
"Change game", laid exactly over the 3D caps; the paper's layer; a visually hidden summary and the
booth's label and receipt for VoiceOver). `machine.js` builds the front (replacing the plain box and
coin door): a weathered face and a proud control panel (material FRONT: enamel thinned where hands
go, chipped to primer and metal at the edges, the panel's lip and shoe height, grime in corners
and under every ledge, scratches, shoe scuffs, the ghost of a scraped-off sticker on a screwed
service plate), the dot display in a screwed black bezel (DISPLAY, a texture the runner paints),
PLAY AGAIN (lit amber) and CHANGE GAME caps in chrome bezels (BUTTON), the ticket dispenser with a
printed TICKETS face, a lamp and a slot (`slotPoint()`), a black coin door worn to steel with two
lit coin mechs, reject buttons and a lock (WORN 2), a scuffed steel kick plate (WORN 1), zinc
screws. `view.js` gains `setDisplay(displayText(...) | null)` and reads `model.front01`,
`dispK`, `btnGlow` and `btnPress` (a warm room spot on the front and the display's spill come in
with `front01`); the neighbour machines show the same front with a dark display.

`play.js`: at the result the camera glides (1.4 s, smoothstep; a cut with reduced motion) from the
shooter's pose to `frontPose` with the same focal length, so it is a move of the eye down past
the hoop and the tray to the front. The display reads the score, NEW BEST or BEST, shots made of
taken, best streak, swishes and banks, the payout lines, and the ticket count as it prints ("- TORN"
once torn). On arrival the buttons arm and the booth's paper strip prints from the slot
(`strip.layout` with the slot, `floorPx` at the face's foot, `floor: 'carpet'`, a `box` round the
paper) and hangs to the carpet; it tears by pulling as everywhere. Play again clears the strip,
resets the machine and glides back up; the coin shows once the camera is home. `hud.js` no longer
has the result card. Resize re-poses everything. Nothing draws once the front has settled.
Checks: `tools/recroom-hoops-rules-test.mjs` (tall camera, the phone's flick, the front's framing,
the glide, the display text).
