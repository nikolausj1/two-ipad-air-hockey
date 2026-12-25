# Rec Room, game six: Pop-A-Shot ("hoops"). Interface contract

Requirements: `docs/rec-room/PRD-popashot.md`. The room, pairing and tickets:
`docs/rec-room/CONTRACT.md`. The sister game built just before this one, with
the same 3D approach: `docs/rec-room/CONTRACT-cornhole.md`. This file fixes the
names and shapes the separately written files share. If something here turns
out wrong, say so in your report; do not quietly change a shared name.

**Scope of this file:** sections 1 to 11 are one machine on one iPad (PRD section 9, M1 and
the touches and tickets of M3). Sections 12 to 27 are **M2, two iPads at once**, written
2026-12-16 (an architect's draft, accepted by the lead). Numbers there marked "measured"
were run against the code of that day with a host world of W 820, H 1180, G 104.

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

**A high hoop on one iPad (2026-12-16, the owner's note: more height between the balls and the
basket, the score aside if it must be).** The one-iPad camera pins the rim's centre, not the
board's top: `soloRimFrac` 0.235 (iPad) and `soloTallRimFrac` 0.28 (phone) are the rim's height
down the picture; 0 falls back to the old board-top pin. With them, pitch 44° / 40°, distance
1.8 m / 1.6 m, and the rail at 1.01 / 0.99, so the balls in the tray lie at about 90% and a shot
travels about two thirds of the screen (the rim was at 31.5% on the iPad and 43.8% on the phone).
The flick scale is untouched (a perfect flick is still about 2,714 px/s). The top of the board is
cut by about 8% on the iPad; the target square, rim and net are whole. With no room above the
board, the score and the clock are two LED units on the wall under the backboard, either side of
the net (`ledLayout` with `geo.ledAside`, set by the one-iPad scene only; the long cabinet of two
iPads keeps its big strip). A ball flicked from a far slot of the tray can pass in front of a unit
for a moment.

**The balls (same date).** `ballart.js`: brown-orange rubber, fine pebbling as a bump, black sunk
seams in the true eight panels, matte, no lettering; each ball's slot turns its pattern and wear
(`uBSeed`), so the four are not copies.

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

---

## 12. What M2 is, and what is decided

PRD-popashot.md milestone M2: both players shoot at the same time for 40
seconds, each on their own machine. The owner picked layout A of
`dev/hoops-layout.html`: two narrow machines side by side, head to toe.

Decisions (each with its reason; the details are in the sections named):

1. **Each machine is a strip half the table wide and both iPads long.** Your
   machine is the right half of the table from where you sit. Its tray and
   ramp are on your iPad; its hoop, backboard, LED and marquee are on the
   other iPad, just past the seam, upright for you. (Section 13.)
2. **The cabinet is drawn long; the sim stays short.** The sim's machine is
   0.85 m deep. A strip is 410 by 2464 px, about 1 to 6. No true-perspective
   camera of a 0.85 m machine fills it. So the view (only the view) splices a
   "bridge" about 3 m long into the ramp between the tray and the hoop, and places the
   balls through a fixed position warp. `sim.js`, `rules.js` and `throw.js`
   do not change and the make window is the one-iPad one. Reason: every other
   way (a longer sim machine, a stretched picture) either re-tunes the game or
   smears the art. (Section 14.)
3. **Two cameras per machine, cut at the seam**: `duoNear` looks down on the
   tray and the bridge (the owner's iPad), `duoFar` is the shooter's frontal
   view of the hoop (the other iPad). The bridge's length is not a free
   number: it is solved from the two cameras so a normal shot leaves the near
   screen as it enters the far one. (Section 15.)
4. **One WebGL canvas and one context per iPad, two viewports**: right half =
   my machine's near part, left half = the other machine's far part, turned
   half a turn. (Section 17.)
5. **Each device runs its own machine live and a replica of the other's from
   tick-stamped inputs** (CONTRACT section 0, as Skee Ball). Both directions
   at once: I am the driver of my machine and the follower of yours. New file
   `games/hoops/table.js`, shaped like `games/alley/table.js`. (Section 19.)
6. **The far part is drawn from a "ghost"**: a throwaway copy of the replica
   stepped forward to the owner's present tick with no new inputs. Reason: the
   far part of your machine is drawn by the other iPad; drawn from the plain
   replica your ball would wait under the bezel for the link delay and a ball
   rolling back would show on both screens at once. The ghost is exact for the
   hoop end because nothing a player does at the tray can reach the hoop end
   in under 0.25 s, and it costs about 0.1 ms a frame (measured: 3.9
   microseconds a sim step). The replica itself stays the truth-exact copy.
7. **The owner's machine is the truth for its own score.** Each owner sends
   one `fin` message when its round has settled. The result on both iPads is
   built from the same two `fin` messages, so the two iPads cannot show
   different scores, whatever a replica did. Replicas are checked against the
   owner once a second by a state hash and repaired by a snapshot.
8. **The host owns the phases**: the countdown start, the tie decision,
   overtime, the result, the rematch. The clock is each machine's own tick
   count; the host starts both countdowns at the same wall moment (section
   19.5). Both machines get exactly `roundS * 120` ticks.
9. **A link drop or a reload before the result: the round is replayed.**
   Simple and safe (PRD 5.3 allows it). A drop while the result is showing
   loses nothing. (Section 19.9.)
10. **The clock never pauses on two iPads.** A menu, a sheet or a hidden tab
    does not stop either machine: a hidden tab catches its ticks up when it
    comes back.
11. **The result**: each iPad dips to black for a fifth of a second, comes
    back as the ordinary one-iPad picture of its own machine, full screen,
    and runs the one-iPad glide to the machine's front, tickets and buttons
    unchanged. Reason: the front, the paper strip, the display and the buttons
    are built and tested for a full screen, and when the round is over the
    other player's hoop no longer needs my left half. (Section 20.6.)
12. **Play again and Change game: either player, once both have taken their
    tickets** (the booth's lock, CONTRACT.md 39.3). (Section 20.7.)
13. **The one-iPad game does not go through `table.js`.** `play.js` keeps its
    solo path; the machine moves to `games/hoops/cab.js` unchanged and both
    paths import it. Reason: least risk to a shipped game.

Not in M2: a computer opponent, pass and play, more than two players, sound
of the other machine on my iPad (each iPad plays its own machine; both are in
earshot).

---

## 13. Frames on two iPads

The room frame is CONTRACT.md's: `cfg = { W, H, G }` in the host's CSS px,
`L = 2H + G`. Seat 0 is the host (room y from `H + G` to `L` is its screen),
seat 1 the guest (room y from 0 to `H`, turned half a turn).

**The strip frame** of machine `s` (the machine of seat `s`): a picture `SW =
W / 2` wide and `L` long. `u` runs to that machine's player's right, `v` runs
toward that player. `v` in `[H + G, L]` is that player's own screen ("near
screen"); `v` in `[0, H]` is the other iPad ("far screen").

    seat 0's strip:  u = x - W / 2,   v = y          (room x in [W/2, W])
    seat 1's strip:  u = W / 2 - x,   v = L - y      (room x in [0, W/2])

So each player's machine is on that player's right, and the two strips meet on
the table's centre line.

**Lanes.** A strip is a lane world of its own: `S = { W: cfg.W / 2, H: cfg.H,
G: cfg.G }`. The owner of a strip sees it as lane role `'host'`, the other
device sees it as role `'guest'` (lane.js: `host: sx = x k, sy = (y - (H + G))
k`; `guest: sx = (SW - x) k, sy = (H - y) k`). On every device, whatever its
room role:

```js
laneNear = createLane(S); laneNear.setView('host',  cw / 2, ch);  // my strip: I am at its near end
laneFar  = createLane(S); laneFar.setView('guest', cw / 2, ch);   // the other strip: I am at its far end
rectNear = { x: cw / 2, y: 0, w: cw / 2, h: ch };   // CSS px, my right half
rectFar  = { x: 0,      y: 0, w: cw / 2, h: ch };   // my left half
```

`k = (cw / 2) / SW = cw / W`, the same scale as the room lane's. A pointer at
screen `(sx, sy)` is in my strip when `sx >= cw / 2`; its strip picture
position is `laneNear.screenToRoom(sx - cw / 2, sy, out)`.

What each iPad draws:

| Half of my screen | What | From which copy | Camera |
|---|---|---|---|
| right | my machine: rail, tray, balls, my hands, the bridge | my live machine | `duoNear` |
| left | the other player's machine: bridge end, gate, hoop, net, backboard, LED score and clock, marquee, turned half a turn (upright for them) | the ghost of my replica of their machine | `duoFar` |

`play.js` also keeps one room lane (`createLane(cfg)`, `setView(mode, cw,
ch)`) for the seam target only (section 20.8).

---

## 14. The long cabinet: `games/hoops/bridge.js` (new, package D1)

Pure maths, no DOM, no state. The sim's coordinates are "true"; the picture's
are "visual". Visual x and z equal true x and z; only y moves.

```js
/** Where the stretch sits, in true metres. */
export const BRIDGE = {
  y0: 0.34,    // on the floor the stretch starts here (beyond every ball that rests in the tray)
  y1: 0.48,    // and ends here (before a ball touching the rim's front, centre at about 0.49)
  yAir: 0.20,  // high in the air it starts here (MACHINE.holdMaxY: a held ball is never stretched)
  h0: 0.20,    // a ball lower than this above the ramp counts as on the floor
  h1: 0.75,    // at this height the start has moved all the way to yAir
  ease: 0.5,   // how much smoothstep is mixed in for a ball in the air (0 on the floor)
};

/** True (y, z) of a ball's centre -> visual y. `len` 0 gives y back unchanged. */
export function warpY(geo, len, y, z) {
  if (!(len > 0)) return y;
  const h = Math.max(0, z - floorZ(geo, y));
  const lift = clamp01((h - BRIDGE.h0) / (BRIDGE.h1 - BRIDGE.h0));
  const ya = BRIDGE.y0 - lift * (BRIDGE.y0 - BRIDGE.yAir);
  const t = clamp01((y - ya) / (BRIDGE.y1 - ya));
  const e = BRIDGE.ease * lift;
  return y + len * ((1 - e) * t + e * t * t * (3 - 2 * t));
}

/** The machine's geometry in visual coordinates: a copy of `geo` (tuning.js machineGeometry()). */
export function visualGeometry(geo, len) -> vgeo
/** The ramp's height at visual y (three straight pieces). */
export function visualFloorZ(vgeo, yv) -> z
```

Facts the functions must have (the camera test checks them):

- `warpY` is the identity for `y <= 0.20` at any height and for `y <= 0.34` on
  the floor: the tray, the hold box, `throw.js` and `view.pick` work in true
  coordinates with no change.
- `warpY(y, z) = y + len` exactly for `y >= 0.48` at any height: the gate
  (0.6), the rim (0.69), the net, the backboard (0.85) are rigid, only moved.
  The far screen shows an exact true-perspective picture of the true
  machine's far part.
- On the floor the stretch is linear in y, so the visual ramp is three
  straight pieces: true slope from `trayLen` to `y0`; one long nearly flat
  piece from `(y0, floorZ(y0))` to `(y1 + len, floorZ(y1))`; true slope again
  from `y1 + len` to `rampEndY + len`. `visualFloorZ` is that profile. A ball
  resting or rolling on the true ramp sits on the visual ramp.
- `warpY` is continuous in y and z and never decreases in y.
- `visualGeometry(geo, len)`: every y of `geo` at or beyond `gateY` moves by
  `len` (`gateY`, `rimY`, `rampEndY`, `backY` and anything derived from them);
  everything at or before `trayLen` stays; plus `bridge: { y0, y1, len, z0:
  floorZ(geo, y0), z1: floorZ(geo, y1) }`. `len = 0` returns an object equal
  to `geo` with `bridge: null`.

What it looks like in motion (measured, default numbers of section 16): a
shot leaves the hand at about 800 px/s for the first 0.14 s, runs up the
bridge at 3,400 to 3,900 px/s for about 0.2 s, crosses the seam about 0.35 s
after release and spends the last half second on the far screen, rising to
its top at 0.6 s and dropping into the hoop at 0.86 s. A ball rolling home
takes 0.6 s from under the hoop to the bridge on the far screen, then shoots
down the whole bridge in about 0.2 s and rolls into the tray at its true
speed. The middle of the machine is fast by construction: it is 14 cm of
truth drawn about 3 m long. This is the look to judge at the first checkpoint
(section 25).

The net (`net.js`) simulates in true coordinates and is drawn moved by `len`.
`netKick` stays in true coordinates. A ball's spin is its true spin (on the
bridge a rolling ball slides visually; accepted).

---

## 15. Cameras: `camera.js` (package D1)

One new export; `makeCamera(cfg, tuning, 'solo')` is untouched, bit for bit.

```js
/** The two cameras of one machine's strip, and the bridge's length they need. */
export function duoCameras(S, tuning) -> { near, far, len }
```

`S` is the STRIP's world `{ W: W / 2, H, G }` (section 13). Both cameras see
VISUAL coordinates. Each has the shape of today's camera (`{ kind, W, L, F,
cx, cy, pitch, ex, ey, ez, f, u, tall, flickScale }`, `kind` `'duoNear'` or
`'duoFar'`), with the principal point `(cx, cy)` at the centre of the camera's
own screen instead of the picture's centre. The function is pure: the host
and the guest get the same answer from the host's `cfg` and tuning. Both
machines use the same pair (the machine is the same; only the lane differs).

Both are ordinary pinholes fitted in closed form from a pitch, a depth `D`
and one pinned point `P = (y, z)` that must land at picture height `vP`:

```
c = cos(pitch), s = sin(pitch)
K  = (cy - vP) * D / F           // P's height over the optical axis, metres
ey = P.y - (D * c + K * s)
ez = P.z + D * s - K * c
f  = [0, c, -s],  u = [0, s, c],  ex = 0
```

(the one-iPad camera is this with `P = (0, 0)`.) The scale at depth `D` is
`F / D` px per metre.

**`duoNear`** (the owner's screen, `v` in `[H + G, L]`):

```
SW = cfg.W, L = 2 * cfg.H + cfg.G
pitch = tuning.duoNearPitchDeg,  D = tuning.duoNearDist
cx = SW / 2,  cy = H + G + H / 2
F  = D * tuning.duoNearFill * SW / (2 * (MACHINE.halfW + 0.03))     // the cabinet's width fills the half at the rail
P  = (0, 0)  (the front rail's foot),  vP = H + G + tuning.duoNearRailFrac * H
tall = 0
flickScale = cfg.H / L      // throw.js divides |vel| by (cam.L * flickScale): the flick is measured in
                            // screen heights a second, exactly as on one iPad (soloWorld has L = screen height)
```

**`duoFar`** (the other iPad, `v` in `[0, H]`), for a bridge of length `len`:

```
pitch = tuning.duoFarPitchDeg,  D = tuning.duoFarDist
cx = SW / 2,  cy = H / 2
F  = D * tuning.duoFarBoardFill * SW / (2 * MACHINE.boardHalfW)     // the backboard's share of the half width
P  = (MACHINE.rimY + len, MACHINE.rimZ)  (the rim's centre),  vP = H - tuning.duoFarRimFrac * H
tall = 0, flickScale = 1 (never thrown through)
```

**The bridge's length.** `tuning.duoBridge > 0` forces it. The default, 0,
solves it: the reference shot (released at `(0, 0.12, MACHINE.handZ)`, loft
`tuning.loftDeg`, gravity `tuning.gravity`, the speed that drops it through
the rim's centre: `v = sqrt(g R^2 / (2 cos^2(loft) (R tan(loft) - h)))` with
`R = rimY - 0.12`, `h = rimZ - handZ`) is flown as a plain parabola at 120
steps a second; `out` is the first step its centre, warped, is above the
near screen's top edge (`project(near, ...).v < H + G`), `in` the first step
it is inside the far screen (`project(far, ...).v < H`, depth positive).
`len` is the smallest length, to 1 cm, searched by halving between 0.5 and 8
m, for which `in - out >= tuning.duoCrossTicks` (`in - out` grows with
`len`). Measured: 2.98 m at 820 by 1180, 2.79 m on every 4 : 3 iPad, 3.22 m
on an iPad mini (744 by 1133). Reason for solving it: the two cameras see a
ball's height differently, so only one length makes a ball in the air hand
over cleanly (at 2.3 m the ball showed on both screens for 8 ticks), and that
length changes with the screen's shape.

Neither camera depends on `G`: each is pinned to its own screen. The gap only
shifts `v`. Reason: the bridge is an invention with no true length to keep,
and its sides taper so little that a gap wrong by 20 mm would move them by
under 2 px. The stretch of bridge hidden under the bezels is whatever the
solved length leaves (about 0.9 m of visual floor, crossed by a rolling ball
in about 50 ms; a ball in the air is hidden for `duoCrossTicks`).

**Where things land** (measured, defaults, H 1180, SW 410; near values are
from the top of the owner's screen, far values are `v` on the far screen,
whose seam edge is `v = 1180`):

| Near screen | px from its top | | Far screen | v | from the seam edge |
|---|---|---|---|---|---|
| rail foot | 1139 | | bridge end (`y1 + len`) | 1154 | 2% |
| tray end (y 0.24) | 1019 | | gate | 1105 | 6% |
| bridge starts (y 0.34) | 963 | | net bottom | 913 | 23% |
| a held ball (y 0.12, z 0.3) | 1028 | | rim centre | 826 | 30% |
| bridge meets the top edge | 0 (visual y about 2.5) | | rim front | 849 | 28% |
| cabinet half width at the rail | 179 | | backboard top | 647 | 45% |
| cabinet half width at the top edge | 162 | | cage wall top | 478 | 59% |
| ball radius at the hand | 48 | | cabinet half width at the seam edge | 166 | |
| | | | ball radius at the rim | 43 | |

The top 40% of the far screen is for the LED score and clock and the marquee
(`machine.js` `ledLayout`: make the digits big, the shooter reads them from
half a metre).

**Seam facts** (`tools/recroom-hoops-duocam-test.mjs` asserts them for these
host screens: 820 by 1180, 834 by 1194, 744 by 1133, 768 by 1024, 810 by
1080, 834 by 1112, 1024 by 1366, 1032 by 1376, each with G 0, 83 and 312, the
gap setting's range):

1. The hoop does not lie across the seam: the projections through `duoFar` of
   the rim (all of its ring), the net's bottom, the backboard's four corners
   and the LED panel are all inside `v` in `[0.04 H, 0.90 H]`, and inside the
   half's width.
2. The rail, the tray, a held ball anywhere in the hold box and the coin
   button's spot project through `duoNear` inside the owner's screen.
3. The cabinet's sides meet across the seam: the half width where `duoNear`
   leaves its top edge and where `duoFar` leaves its bottom edge differ by
   under 12 px (measured: 162 and 166 at 820 by 1180; 7 px apart on the mini,
   1 px on the 4 : 3 iPads).
4. The crossing: for the reference shot and the same shot 6% and 12% softer
   and harder, `in - out` is 0 to 4 ticks, the far screen never first
   (measured: 0 to 3 on every screen above).
5. `flickScale`: the same finger speed in CSS px a second gives the same
   `sp` in `throw.js` through `duoNear` as through the solo camera of a screen
   as tall.
6. `makeCamera(cfg, tuning, 'solo')` returns what it returned before (deep
   equal against values frozen in the test), and `duoCameras` returns the
   same object for the same input twice.

**`pictureMatrix`.** `games/cornhole/camera.js` `pictureMatrix` assumes the
principal point is the picture's centre. `games/hoops/camera.js` stops
re-exporting it and exports its own:

```js
export function pictureMatrix(cam, near, far, out) {
  cornholePictureMatrix(cam, near, far, out);
  const ox = (2 * cam.cx) / cam.W - 1;
  const oy = 1 - (2 * cam.cy) / cam.L;
  if (ox !== 0 || oy !== 0) {            // never true for the solo camera: bit for bit
    out[0] += ox * out[3];  out[4] += ox * out[7];  out[8] += ox * out[11];  out[12] += ox * out[15];
    out[1] += oy * out[3];  out[5] += oy * out[7];  out[9] += oy * out[11];  out[13] += oy * out[15];
  }
  return out;
}
```

(column-major: this adds `ox` times the w row to the x row and `oy` times it
to the y row.) `project` and `unproject` already honour `cx` and `cy`. The
test checks `pictureMatrix` against `project` for both new cameras: a point's
clip position over w, mapped to the picture, equals `project`'s `(u, v)` to
1e-6.

---

## 16. `tuning.js` (package D1)

New keys in `TUNING` (so `sanitizeTuning` keeps them), with `LABELS` and
`TUNING_META` entries in a group "Two iPads":

| Key | Default | Meaning |
|---|---|---|
| `duoBridge` | 0 | the bridge's visual length in metres; 0 = solved from the cameras (section 15) |
| `duoCrossTicks` | 2 | when solved: a normal shot is under the bezels this many ticks |
| `duoNearPitchDeg` | 66 | the near camera looks down this steeply |
| `duoNearDist` | 9 | its depth to the rail, metres (large: nearly no taper) |
| `duoNearRailFrac` | 0.965 | the rail's foot, as a fraction of the owner's screen from its top |
| `duoNearFill` | 0.95 | the cabinet's width at the rail as a fraction of the half |
| `duoFarPitchDeg` | 18 | the far camera's pitch (a shooter's view of the hoop) |
| `duoFarDist` | 4.5 | its depth to the rim, metres |
| `duoFarRimFrac` | 0.30 | the rim's centre, as a fraction of H beyond the seam edge |
| `duoFarBoardFill` | 0.70 | the backboard's width as a fraction of the half |

`MACHINE`, `machineGeometry()`, `floorZ` and every existing key keep their
values. `play.js` (D3) adds the ten keys to `CAMERA_KEYS`. D1 may change these
defaults while tuning the look, provided the seam facts of section 15 hold.

---

## 17. The view on two iPads: `view.js`, `machine.js` (package D1)

One canvas, one WebGL2 context, the existing programs and the one shadow
target. New API beside the old, which does not change:

```js
view.setScene(geo, cam)                     // one iPad: as today
view.draw(model, now)                       // one iPad: as today (same code path, same pixels)
view.pick(model, sx, sy)                    // one iPad: as today

view.setDuo({ geo, len, near, far })        // two iPads: geo = the true machineGeometry(); builds the long cabinet
                                            // from visualGeometry(geo, len); near, far, len from duoCameras()
view.drawDuo(parts, now)                    // parts = [nearPart, farPart], drawn in that order
view.pickDuo(part, sx, sy)                  // a grabbable ball of part.model under screen (sx, sy), or -1
view.setSolo()                              // back to the scene given to setScene (the result, section 20.6)
```

```js
part = {
  model,                 // a section 7 model; model.lane is the STRIP's lane (laneNear or laneFar)
  cam,                   // the near or the far camera
  rect: { x, y, w, h },  // the viewport in CSS px, top left origin (rectNear, rectFar)
  zone: 'near' | 'far',
}
```

`drawDuo`, per part: shadow pass into the shared shadow target with the
light's box fitted to that part's visible stretch of the cabinet (near:
visual y from -0.15 to where the near camera's top edge meets the ramp, plus
0.3; far: from where its bottom edge meets the ramp, less 0.3, to `backY + len
+ 0.1`); then `gl.viewport` and `gl.scissor` to `rect` (device px, y
flipped), scissor test on, clear; then `pictureMatrix(part.cam, 0.05, 40,
picM)`, `screenMatrix(model.lane, rect.w, rect.h, scrM)`, `mul4(scrM, picM,
vpM)` and the usual order (cabinet, gate, room, balls, net, cage). The scissor
test is switched off after both parts. Differences from the one-iPad draw:

- every ball is placed at `(x, warpY(geo, len, y, z), z)`; the gate bar and
  the net are drawn moved by `len`; ball shadows follow from the visual place;
- no idle neighbours (`setNeighbours(false)` is implied);
- `model.side` picks red or blue per part (two machines, two colours: both
  board and sign paints exist already, `model.side` wins over `setSide`);
- the "nothing changed, skip the frame" signature is not used: both parts are
  drawn every frame while `phase` is not `'attract'`; in attract the
  one-iPad 25 fps cap applies;
- `model.front01`, `dispK`, `btnGlow`, `btnPress` are 0 or absent (the front
  is only seen through the solo scene).

`machine.js` `buildMachine(geo)`: when `geo.bridge` is set, the ramp is the
three pieces of section 14, the cabinet's sides, rods and trim run the whole
length, and along the bridge (visual y from `y0` to `y1 + len`) the sides are
low walls (`railZ + 0.04` high) with no cage netting and no roof bars, so the
near camera looks straight down onto the ramp; the full cage starts at `y1 +
len`. Chevrons or lane marks on the bridge's ramp (layout A shows chevrons)
make its length read; they repeat about every 0.3 m. With `geo.bridge` null
the function builds exactly what it builds today. `gateBar`, `ledLayout`,
`paintBoard`, `paintSign`, `machinePitch` take the visual geometry and need
no other change.

`model.otherScore` (section 7) is used at last: each part's model carries the
OTHER player's score for the small second readout on that machine's LED.

Performance budget: two parts, two shadow passes, eight balls, 60 fps at dpr 2
on an iPad. If the two shadow passes cost too much, the far part's shadow may
drop to every second frame; say so in the handback.

Done means: the camera test passes; `dev/hoops-duo-look.html` (section 24)
shows both strips of both machines head to toe with a ball visibly crossing
the seam; `dev/hoops-art.html` and `dev/hoops.html` look and measure as before
(same fps, a screenshot at a fixed time compares equal to one taken before the
change); `tools/recroom-hoops-test.mjs`, `recroom-hoops-rules-test.mjs` and
`recroom-hoops-sound-check.mjs` pass untouched.

---

## 18. The machine: `games/hoops/cab.js` (new, package D2)

`createMachine` moves out of `play.js` word for word (with `TPS`,
`GATE_TICKS`, `ROLL_TICKS`, `LOG_MAX`, which it exports), and gains what two
iPads need. With the new options left out it behaves exactly as today.

```js
export const TPS = 120, GATE_TICKS = 42, ROLL_TICKS = 132, LOG_MAX = 4000;

export function createMachine({ side, tuning, on, duel = false, onInput = null }) -> machine
```

- `onInput(entry)`: called from `log()` for every entry pushed to `inputs`
  (`{ tick, kind, ...data }`), after the push. The table sends them.
- `duel: true` changes four things:
  1. `coin()` drops the gate only: `gateTick = coinTick + GATE_TICKS`,
     `countTick = -1`, no `round().arm`. It logs `coin { gateTick }`.
  2. The stage test in `step()` becomes `stage === 'coin' && countTick >= 0 &&
     tick >= countTick` (the same thing on one iPad, where `countTick` is
     never negative in stage `'coin'`).
  3. In stage `'done'`, instead of `match.decide(...)`: when
     `round().settled(tick, liveShots())` the stage becomes `'wait'` and
     `on('settled', { r: part, score: round().score, tick })` fires. The
     machine never decides it is over by itself.
  4. New stage `'wait'`: settled, the verdict is the table's. `canGrab` is
     false in it (as in `'done'`).
- New members:

```js
machine.duel
machine.part                 // 0 the round, 1.. the overtimes
machine.rolled               // sim.gateOpen && sim.tick >= gateTick + ROLL_TICKS
machine.countTick            // -1 or the tick the countdown starts
machine.count(at, r)         // duel only. Legal when (r === 0 && stage === 'coin' && countTick < 0)
                             // or (r === part + 1 && stage === 'wait'), and at > sim.tick. Sets part = r,
                             // countTick = at, startTick = at + Math.round((tuning.countdownS || 3) * TPS);
                             // r === 0: round().arm(startTick); else round().armOvertime(startTick);
                             // lastCount = 0, wasHot = false, stage = 'coin'; logs count { at, r };
                             // on('armed', { r, at, startTick }). Returns true if it took.
machine.finish()             // duel only: stage = 'over'; on('over', { stats: round().stats() }). Not logged.
machine.apply(entry)         // a replica replays one logged entry: 'reset' -> reset(), 'coin' -> coin(),
                             // 'count' -> count(entry.at, entry.r), 'grab' -> grab(entry.id),
                             // 'drop' -> drop(entry.id, entry.x, entry.y), 'shoot' -> shoot(entry.id, entry.shot).
                             // 'gate' is never sent (step() makes it). Returns false if the machine refused
                             // (a replica that refuses is out of step: section 19.8).
machine.getState()           // { sim: sim.getState(), match: match.getState(), stage, part, coinTick, gateTick,
                             //   countTick, lastCount, lastSecond, wasHot, held: [[id, x, y, z], ...] }
machine.setState(s)          // the inverse; survives JSON; no events
machine.hash()               // unsigned 32-bit FNV-1a over sim.tick, sim.gateOpen, every ball's FIELDS values
                             // in sim.getState() order, then the round's state fields in rules.js FIELDS order.
                             // Numbers as their 8 Float64 bytes, true 1, false 0, null or undefined -1,
                             // strings by char code. Stage and held are not in it.
```

In a duel the overtime's stage order is `wait -> coin -> countdown -> play ->
done -> wait`: the gate is already open, so stage `'coin'` only waits for
`countTick` and lets the players pick balls up. `'second'`, `'hot'`, `'end'`
fire as in the round (`round().hot` is false in overtime already).

`shoot()` on a replica: the log only ever holds a `shoot` entry for a shot
that went (a refused one is logged as `drop`), so `apply` of a `shoot` entry
must return `'shot'`; anything else is a refusal.

---

## 19. The link: `games/hoops/table.js` (new, package D2)

No DOM. One per device, on two iPads only.

```js
export function createHoopsTable({ mode, cfg, tuning, send, rtt, peerPresent, random, now, on }) -> table
```

`mode` `'host' | 'guest'`. `cfg` the host's world. `tuning` a live sanitized
object (the host's own; on a guest, the one in the host's `cfg` message).
`send(msg)`, `rtt()` (ms or null), `peerPresent()` as main.js passes them.
`now()` defaults to `performance.now`, `random` to `Math.random` (unused
today, kept so the signature matches alley's). `on(type, data)` hears events.

### 19.1 Members

```js
table.mode, table.seat            // 0 host, 1 guest
table.cfg, table.tuning
table.own                         // my machine (cab.js, duel: true): live
table.rep                         // the replica of the other machine: truth, a little behind
table.far                         // the other machine as drawn: the ghost (19.4); a cab.js machine too
table.linked                      // the replica has a base and no known hole
table.phase                       // 'attract' | 'round' | 'over' | 'idle'
table.epoch                       // the host's game counter, from 1
table.part                        // 0 the round, 1.. overtimes
table.result                      // null | { sc: [s0, s1], w: 0 | 1 | null, ot }
table.calibOn
table.lastTick                    // the `now` of the last tick()
table.canCoin                     // phase === 'attract' && own.stage === 'attract' && linked && peerPresent()

table.tick(now)                   // every frame and every background tick
table.coin()                      // my coin; false unless canCoin
table.grab(id), table.hold(id, x, y, z), table.drop(id, x, y), table.shoot(id, shot)   // straight to own
table.again()                     // a new game: the host does it, a guest asks
table.onMessage(msg), table.onPeer(ev)          // ev: 'joined' | 'left' | 'rejoined'
table.sync()                      // host: a guest is new here (main.js after creating; also on a forwarded `sync`)
table.resync()                    // this tab woke: ask for what may have been missed
table.applyState(msg)             // a guest's first `state` (main.js); the same as onMessage(msg)
table.requestCfg(cfg, tuning)     // host: a new world and/or tuning (either may be null)
table.setCalib(on)                // host: the seam target on both screens
table.dispose()
```

Events: `'m' { seat, copy: 'own' | 'rep', type, data }` (every machine event of
the live machine and of the replica; the ghost is mute), `'phase' { phase,
epoch }`, `'go' { r }`, `'over' { sc, w, ot }`, `'void' { why: 'left' | 'reload'
| 'again' | 'asked' }`, `'link' { linked }`, `'desync' { seat, k }`, `'cfg' {
cfg, tuning }`, `'calib' { on }`, `'notice' { text }`.

### 19.2 Constants

```js
const BEAT_TICKS = 4;        // a beat every 4 ticks (30 a second) from the first coin to the result
const BEAT_IDLE_TICKS = 30;  // 4 a second otherwise
const HASH_TICKS = 120;      // a state hash rides on a beat once a second
const GHOST_MAX = 30;        // the ghost runs at most 0.25 s ahead of the replica
const GO_TICKS = 60;         // the countdown starts half a second after the host says go
const FIX_RETRY_MS = 1000;   // an unlinked follower asks again this often
const MAX_STEPS = 1200;      // the most replica ticks made up in one tick() (10 s)
const MAX_CATCHUP_S = 60;    // the most of my own machine's time made up in one tick()
const MAX_OVERTIMES = 3;     // still level after this many: a draw (flagged for the owner, section 27)
```

### 19.3 My machine: the driver

`table.tick(now)`, in this order:

1. Step `own` so its tick follows the wall clock: `acc += min(dt,
   MAX_CATCHUP_S)`, one `own.step()` per `1 / 120` s. No pause ever: `play.js`
   passes no "blocked". (A tab hidden for 3 s steps 360 ticks in its next
   frame; 12 000 steps measured at 47 ms.)
2. If `own.tick` has passed a multiple of `HASH_TICKS`, take `h = own.hash()`
   now, before anything of this frame enters.
3. Host decisions and both sides' reports (19.5, 19.6). They may call
   `own.count(...)`, which logs an input at `own.tick`.
4. Inputs: every `onInput(entry)` from `own` is sent at once as an `in`
   message, whether it came from a pointer event between frames or from step
   3. `gate` entries are not sent.
5. A `beat` if `own.tick - lastBeatTick >= BEAT_TICKS` (or the idle rate).
6. The replica and the ghost (19.4).

Every input is stamped with the tick it entered at (`entry.tick`, the sim's
tick when the method was called: the machine applies inputs between steps).
The promise, as alley's `k`: **a `beat { k }` says nothing of mine enters
before tick `k` that I have not already sent**. An `in` with tick `k` says the
same for itself.

### 19.4 Your machine: the replica and the ghost

The replica is a `createMachine({ duel: true, ... })` whose events go out as
`'m'` with `copy: 'rep'`. It only ever moves by `setState` (a `snap`) and by
`apply` and `step`, so it is the owner's machine exactly, some ticks late.

- `next`: the index of the next `in` wanted. `in` messages are held in a map
  by `i` and moved to an ordered list `todo` as they become consecutive (the
  real link keeps order; the test's link does not).
- `promise`: the highest tick the replica may reach. An `in` with tick `k`,
  once everything up to it is in `todo`, raises it to `k`. A `beat { i, k }`
  raises it to `k` once `next >= i`; an older beat is dropped.
- The loop, each `tick()`:

```
n = 0
loop:
  while todo[0] and todo[0].k === rep.tick:  if (!rep.apply(todo.shift())) -> out of step (19.8)
  if todo[0] and todo[0].k < rep.tick -> out of step
  if rep.tick >= promise or n >= MAX_STEPS: stop
  rep.step(); n++
  if a hash is due for rep.tick and rep.hash() !== it -> out of step
```

  So the replica runs as far as it is allowed, at once. It is never smoothed
  and never drawn. An input can be late in wall time but never late in ticks:
  the replica cannot pass a tick whose inputs it might not have.

- The owner's tick now, estimated: for every `in` and `beat` received at
  local time `t` (ms): `o = k - t * 0.12`; `off = (off === null) ? o :
  Math.max(off - 0.01, o)` (the freshest message wins, with a slow leak for
  clock drift). `est(t) = t * 0.12 + off + (rtt() || 0) * 0.06`.
- **The ghost**: a third machine (`duel: true`, `on` a no-op). After the
  replica loop, if the replica's stage is `'attract'` or `'over'`, or not
  linked, `table.far` IS the replica. Otherwise: `far = clamp(Math.floor(
  est(now)), rep.tick, rep.tick + GHOST_MAX)`; `ghost.setState(
  rep.getState())`; `while (ghost.tick < far) ghost.step()`; `table.far` is
  the ghost. It is rebuilt from the replica every frame, so a wrong guess
  lasts one frame. It is right for everything the far screen shows because an
  input at the tray (a grab, a drop, a shot leaving the hand) needs more than
  0.25 s to reach visual y beyond the seam. Its score and clock (the LED) are
  the ghost's own: a basket shows the moment the ball drops.

To switch the ghost off (if it ever misbehaves on real iPads): `GHOST_MAX =
0` and make the replica loop stop at `min(promise, floor(est) - 10)`, alley's
buffer. One line each; not built as a setting.

### 19.5 Phases and the shared clock (the host decides)

```
attract --both coins in, both rolled--> round (part 0) --both settled-->  not level: over
                                                                           level: round (part + 1), up to MAX_OVERTIMES
over --again--> attract        any drop or reload before over --> attract (a new epoch)
```

- **Coin in.** `table.coin()` calls `own.coin()`: my gate drops, my balls
  roll (the input `coin` goes to the other device, whose replica and ghost
  drop the gate on its far screen). I may pick balls up; a flick before the
  buzzer only sets the ball down, as on one iPad.
- **Go.** The host, in step 3 of `tick`, when `phase === 'attract'`, `linked`,
  `own.stage === 'coin'`, `rep.stage === 'coin'`, `own.rolled`, `rep.rolled`
  and no go is out: `own.count(own.tick + GO_TICKS, 0)`, send `go { e, r: 0
  }`, `phase = 'round'`, `part = 0`, `on('go', { r: 0 })`.
- The guest, on `go { e, r }` for its epoch: `lead = Math.max(1, GO_TICKS -
  Math.round((rtt() || 0) * 0.06))`; `own.count(own.tick + lead, r)`; `phase =
  'round'`; `part = r`; `on('go', { r })`. If `count` refuses, send `void { e
  }` (19.9).
- So the "start tick both know" is, for each machine, a tick on that
  machine's own line, put there by a `count` input that both copies of that
  machine apply. The two countdowns start at the same wall moment to within
  the link's asymmetry (a few ms on a LAN); each machine then runs exactly
  `countdownS * 120` ticks of countdown and `roundS * 120` of play
  (`overtimeS * 120` in overtime) on its own device's clock. Neither player
  can get a longer clock: a slow device only gets its horn later in wall
  time.
- **The horn and a ball in the air.** Each owner's machine decides its own
  shots: `round().canShoot(tick)` at release, and `rules.js` already counts a
  basket whose `shotTick` is inside `[startTick, endTick)` even when it drops
  after the horn. The machine goes to `'wait'` only when `round().settled`
  (no live shot, or 4 s after the horn).
- **Fin.** When `own` fires `'settled' { r, score, tick }`, the table records
  `fin[seat][r]` and sends `fin { s, e, r, sc, k }`. When the replica fires
  its own `'settled'` for the same part, its score is compared with the
  owner's `fin`; a difference is `'desync'` (19.8). The replica's number is
  never used for the result.
- **The verdict.** The host, when it has `fin[0][part]` and `fin[1][part]`:
  - scores differ, or `part === MAX_OVERTIMES`: `result = { sc, w, ot: part
    }` (`w` the higher seat, or null when level), send `over { e, sc, w, ot
    }`, `own.finish()`, `rep.finish()`, `phase = 'over'`, `on('over',
    result)`.
  - level: `own.count(own.tick + GO_TICKS, part + 1)`, send `go { e, r: part +
    1 }`, `on('go', ...)`. The guest does as for the first go. Scores and
    counts carry on; the streak starts again (`armOvertime`).
- The guest, on `over`: `result` from the message, `own.finish()`,
  `rep.finish()`, `phase = 'over'`, `on('over', result)`. It also checks
  `sc[1]` against its own `fin` (a difference is `'desync'`, and cannot happen
  on an in-order link).
- **Again.** `table.again()`: the host runs `newGame('again')`: `epoch += 1`,
  `own.reset()`, fins and result cleared, `phase = 'attract'`, send `state`,
  `on('phase')`. A guest sends `again { e }`; the host, if `e` is its epoch,
  does the same. A guest that receives any host message with a newer `e`
  first does: `epoch = e`, `own.reset()`, clear, `phase = 'attract'`,
  `on('phase')`, and then handles the message (so a `go` that overtakes its
  `state` still works).

### 19.6 Messages

Every message gets `gm` from main.js's `send`. Names avoid main.js's link
messages (`bye sync room pick game tix`) and the transport's (`hello welcome
full _*`). `s` is the machine's seat (0 host, 1 guest), `e` the epoch, `k` a
tick on machine `s`'s line. JSON carries doubles exactly, so a shot's numbers
arrive bit for bit; they are sent, never recomputed (`throw.js` uses
trigonometry).

Machine stream (each device sends these about its own machine; no `e`: the
stream is about the machine, not the game):

| `t` | Fields | When | Size | Rate |
|---|---|---|---|---|
| `in` | `s, i, k, a` + the entry's own fields | every logged input of `own` except `gate`, at once. `i` counts this machine's `in` messages from 0 since the table was made; `a` is the entry's kind. `reset {}`; `coin { gateTick }`; `count { at, r }`; `grab { id }`; `drop { id, x, y }`; `shoot { id, shot: { x, y, z, vx, vy, vz[, wx, wy, wz] } }` | 45 to 160 bytes | a few a second at most |
| `beat` | `s, i, k[, h]` | `i` = the next `in` index, `k = own.tick`. `h` = `own.hash()` at `k` when `k` crossed a multiple of `HASH_TICKS` this frame | 40 bytes | 30 a second from the first coin to the result, else 4 |
| `snap` | `s, i, k, st` | `st = own.getState()`, `k = own.tick`, `i` = the next index. Sent on `fix`, on `onPeer('joined' | 'rejoined')`, by the host in `sync()`, and by a guest right after its first `state` | about 1 KB | rare |
| `fix` | `s` | "send me a `snap` of machine `s`": from a follower that is not linked, at once and every `FIX_RETRY_MS` while `peerPresent()` | 20 bytes | rare |

Game messages:

| `t` | From | Fields | When |
|---|---|---|---|
| `cfg` | host | `game: 'hoops', W, H, G, tuning, e` | `sync()`, `requestCfg()`. main.js builds a guest from it; a running guest's table applies it (`'cfg'` event: `play.js` lays out again). A tuning that differs is only sent while `phase !== 'round'` and is followed by a new game (`newGame('asked')`), so no machine ever changes tuning with a ball in play |
| `state` | host | `e, ph: 'attract' | 'round' | 'over', r, res: result | null, calib` | after every `cfg`, on every epoch change, on `onPeer('joined' | 'rejoined')`, in answer to `ask` |
| `go` | host | `e, r` | 19.5 |
| `fin` | both | `s, e, r, sc, k` | own machine settled part `r` |
| `over` | host | `e, sc: [s0, s1], w, ot` | 19.5 |
| `again` | guest | `e` | the guest's Play again, or its menu's New game |
| `void` | guest | `e` | the guest dropped the round on its own (19.9) or could not take a `go` |
| `ask` | guest | none | `resync()`: the host answers `state` |
| `calib` | host | `on` | `setCalib` |

A `sync` message (main.js forwards the link's `sync` to the host's
`play.onMessage`) is handled as `table.sync()`.

A guest's handling of `state`: a newer `e` as in 19.5; `ph: 'over'` with a
`res` while the guest has no result of its own (it was reloaded after the
result) sets `phase = 'idle'`: no coin, a help line, until the next epoch;
`ph: 'round'` with the guest's own machine in `'attract'` (it dropped the
round and the host did not) makes it send `void { e }`. `calib` sets
`calibOn`.

### 19.7 Late and out-of-order messages

- A late `in` or `beat` only holds the replica back (19.4). The ghost stops
  0.25 s ahead of the replica, so the far picture freezes rather than invents;
  it jumps forward when the messages arrive.
- The result waits for both `fin`s. An owner sends its `fin` after its own
  machine settled, so no shot can arrive "after the result".
- `go`, `fin`, `over`, `again`, `void` carry `e` and are ignored when `e` is
  older than the receiver's epoch; `fin` and `go` are keyed by `r`, so a
  repeat or a swap changes nothing.
- The real link is ordered and reliable while it is up (CONTRACT-alley.md
  section 14); the handling above is for the test's unkind link and for the
  moments around a drop.

### 19.8 Out of step

A follower marks its replica not linked (`on('link', { linked: false })`) and
sends `fix` when: it has no base yet; a hash differs; `apply` refuses; an
input arrives for a tick already passed; a beat's `i` is more than 64 ahead
of `next` for over a second (a lost input); a replica's settled score differs
from the owner's `fin`. All but the first also fire `'desync'`. The owner
answers with a `snap`; the follower does `rep.setState(st)`, `next = i`,
`promise = k`, clears `todo` and the held map of older messages, and is
linked. While not linked, `in` and `beat` for that machine are dropped and
`table.far` is the frozen replica.

On an in-order link with a correct sim this never fires after the first
link-up; the test asserts so. It exists so a bug shows as a one-second
freeze on the far screen instead of a wrong picture for the rest of the
round, and because the result never depended on the replica anyway.

### 19.9 Drops and reloads: the round is replayed

PRD 5.3 offers "resume, or the round is replayed". **Replayed**, because a
reloaded page has lost its own live machine and its player's clock has
stalled while the other's ran on, and one rule for every kind of break is the
one that gets tested.

"Under way" below means `phase === 'round'`, or `phase === 'attract'` with
`own.stage !== 'attract'` (a coin is in).

- **`onPeer('left')`**, either device, under way: `own.reset()`, fins
  cleared, `phase = 'attract'`, `on('void', { why: 'left' })`, notice "The
  other iPad dropped out. This round starts over." The host also does `epoch
  += 1`. A guest remembers `lost = epoch`. Not under way, or `phase ===
  'over'`: nothing (the result and the tickets stay). In every case the
  replica is marked not linked, and `canCoin` is false while the peer is
  away (the coin button shows "Waiting for the other iPad").
- **`onPeer('joined' | 'rejoined')`**: both send a `snap`; the host sends
  `state`; a guest with `lost === epoch` sends `void { e: lost }`.
- **Host on `void { e }`** with `e === epoch` and under way: `newGame('left')`
  (a new epoch, `state` out).
- **Guest reloaded**: its page asks the room (`sync`); main.js answers `game`
  and forwards `sync` to the host's table: `table.sync()`. If under way:
  `newGame('reload')` with the notice above. Then `cfg`, `state`, `snap`. The
  new guest table is built by main.js from `cfg`, gets `state` (`applyState`
  or `onMessage`), resets its machine, sends its own `snap`, and asks `fix`
  for the host's machine. Both are in attract; the coins go in again.
- **Host reloaded**: main.js's `game` message rebuilds the guest from the new
  host's `cfg` (CONTRACT.md's rule). Everything is new on both; a round under
  way is gone.
- **A reload while the result shows**: the reloaded guest is `'idle'` (19.6)
  until the host's player presses Play again or Change game; a reloaded host
  takes both back to attract. Tickets already printed are in the wallets
  (as on one iPad; a reload during the 1.4 s glide before the strip prints
  loses that payout, also as on one iPad).
- **A tab that was hidden and comes back with the link still up**
  (`resync()`): `ask`, `fix` for the other machine, and a `snap` of its own.
  Its own machine catches its ticks up in the next `tick()`. No round is
  lost.

---

### 19.10 As built (D2, 2026-12-16): where the code differs from the text above

`tools/recroom-hoops-duo-test.mjs`: 130 checks, about 21 s, T1 with the full 200 rounds. Trust the
code over 19.1 to 19.9 on these points:

1. While a replica is not linked, `in` and `beat` are kept (bounded), not dropped: a `snap` that the
   stream overtakes on a reordering link would otherwise leave a hole. The snap discards what it
   already contains. A snap older than a linked replica is ignored.
2. Any hole in the `in` stream that lasts over 1 s (`HOLE_MS`) asks for a `fix` (the text's "64
   ahead" would stall the far picture for the rest of the round after one lost input).
3. A follower with no base sends its first `fix` after `FIX_RETRY_MS` (the host's snap normally
   arrives with `state`); a repair after a desync asks at once.
4. `'desync'` is `{ seat, k, why }`. `state` may carry `why`, so a guest's `'void'` has the right
   reason.
5. `table.far` builds the ghost lazily, on the first read after each `tick()` or snap.
6. The beat that carries a hash goes out straight after stepping, before that frame's inputs, so its
   `k` is the tick that was hashed.
7. On `go` the guest steps its own machine to now before choosing its start tick.
8. The machine's first `reset` entry (its birth) is not given to `onInput`. `sync()` marks the
   replica unlinked (a reloaded guest's machine is new).
9. `hash()` skips the round's `overtime` flag and folds -0 into 0 (JSON cannot tell them apart).
10. A guest's `epoch` starts at 0 and takes the host's from its first message. A repeated `go` is
    ignored. A guest in `'round'` that receives `state { ph: 'over', res }` treats it as `over`.
11. `requestCfg(null, tuning)` applies whenever `phase !== 'round'`, the result included, and starts
    a new game: `play.js` holds a tuning change until the result is gone.
12. T10's frozen numbers depend on `tuning.js`'s physics defaults: change those and T10 must be
    recorded again from the one-iPad machine.

### 17.1 As built (D1, 2026-12-16)

`camera.js` also exports `referenceShot` and `crossing` (the test uses them). Solved bridge lengths
at G 0: 2.99 m (820 by 1180), 2.96 (834 by 1194), 3.23 (744 by 1133), 2.79 to 2.80 on the 4 : 3
iPads. On the long cabinet only: the LED panel is 0.20 m tall with digits 0.128 m (the other
player's score 0.088 m, on the same line, no unlit segments); low side walls (0.14 m) with amber
lamps along the bridge; thinner chevrons in the machine's own enamel; the room's far-wall neon is
replaced by a dim back wall; each part's shadows are drawn at half strength with a wider penumbra
(`uShStr`, `shadowSoft`); the spot light's pool is set per part. `gateBar`, `ledLayout` and
`buildMachine` read the visual floor when `geo.bridge` is set. No `duo*` default was changed.
`tools/recroom-hoops-duocam-test.mjs`: 25 checks. One device's `drawDuo` at 1640 by 2360 measured
3.7 to 3.8 ms a frame on a Mac's GPU. Still weak: the flat back wall; a ball mid-bridge looks large
and low on the far screen for a moment; the blue machine's chevrons read lavender.

---

## 20. `play.js`, `hud.js`, `result.js` on two iPads (package D3)

`createPlay(o)`: `const mode = o.mode === 'host' || o.mode === 'guest' ?
o.mode : 'solo'`. `createMachine` is imported from `cab.js` and the copy in
`play.js` is deleted. The solo path is otherwise untouched: same machine, same
`advance`, same view calls, same HUD, same result.

### 20.1 Set-up

```js
table = createHoopsTable({ mode, cfg: o.cfg, tuning: tune, send: o.send, rtt: o.rtt,
                           peerPresent: o.peerPresent, on: onTable });
me = table.seat;  mach = table.own;
```

The host's `tune` is its saved tuning (with `tuningOverrides`); a guest's is
`sanitizeTuning(o.tuning)`. The machine's colour is the seat's: host red (0),
guest blue (1); `setLook` is saved but not applied on two iPads.

`layoutScene()` on two iPads: the lanes and rectangles of section 13; `{ near,
far, len } = duoCameras(S, tune)` with `S` from `table.cfg`;
`view.resize(viewW, viewH, pixelRatio)`; `view.setDuo({ geo, len, near, far
})`; every thrower gets `setCamera(near, geo, tune)`; `hud.setArea({ x: viewW
/ 2, w: viewW / 2 })`.

### 20.2 A frame

`frame(now, blocked)`: `table.tick(now)` always (no pause); `blocked` only
cancels holds and hides the coin button. `backgroundTick(now)` is
`table.tick(now)`. `lastTick` is `table.lastTick`. Then two models from one
`buildModel(machine, model, opts)` (today's function, made to take the
machine and the model object):

- `nearModel` from `table.own`: `lane = laneNear`, `side = me`, held balls at
  the hand, `grabbable` filled, `otherScore = table.far.round.score`.
- `farModel` from `table.far`: `lane = laneFar`, `side = 1 - me`, no held
  balls (a ball in the other player's hand is at their tray, off this
  screen), `grabbable` empty, `otherScore = table.own.round.score`,
  `flashScore01` from the replica's `score` events.

`view.drawDuo([{ model: nearModel, cam: near, rect: rectNear, zone: 'near' },
{ model: farModel, cam: far, rect: rectFar, zone: 'far' }], now)`.

`hot`, `lit`, `countdown`, `timeLeftS`, `phase`, `gate01` come from whichever
machine the model is built from, so the hot lights and the lit rim of my
machine show on the other iPad from its ghost, and the tray end of my machine
shows them from my live machine. Stage `'wait'` and `'over'` map to phase
`'done'`.

### 20.3 Touch

Only my half takes touches: a pointer down at `sx < viewW / 2` is ignored
(the other player's hoop is not a button). `view.pickDuo(nearPart, sx, sy)`
finds the ball; the thrower works in strip picture coordinates
(`laneNear.screenToRoom(sx - viewW / 2, sy, out)`); `onHold`, `onShot`,
`onLift`, `onCancel` call `table.grab/hold/drop/shoot` exactly as they call
the machine today. `throw.js` does not change (it reads `cam.L` and
`cam.flickScale` only; `duoNear` sets both so a flick means what it means on
one iPad).

### 20.4 Coin, gate, countdown

- `hud.showCoin(table.canCoin && !blocked, x, y)` in my half, over my tray
  (the near camera's projection of the coin spot, plus `rectNear.x`).
  `onCoin` calls `table.coin()`.
- My coin is in and the other is not: `hud.wait('Waiting for the other
  player')`. The other's is in and mine is not: `hud.wait('The other player is
  ready')` above the coin button. The peer is away or the replica is not
  linked: `hud.wait('Waiting for the other iPad')` and no coin button.
  `phase === 'idle'`: `hud.wait('The other player is finishing up')`.
- `'go'` then my machine's `'count' { n }` events: `hud.countdown('3' | '2' |
  '1')` centred in my half, with the count sounds; `'start'`: the buzzer. In
  overtime `'go' { r >= 1 }` first shows `hud.call('OVERTIME', ...)` in my
  half. The far LED shows the same count from the ghost.
- The gate is a bar on the machine's far part: I see my gate drop on the
  other iPad, and my balls roll down the bridge onto mine.

### 20.5 Sounds and calls

- Sounds: every `'m'` event with `copy: 'own'` goes through today's
  `onMachine` sound mapping. Events with `copy: 'rep'` make no sound (the
  other iPad plays its own machine).
- Calls at a hoop ("SWISH", "+3", the streak): the hoop of machine `s` is on
  the other iPad, so they are shown there, from `copy: 'rep'` `score` events,
  at the far camera's projection of the rim plus `rectFar`, turned half a
  turn: `hud.call(text, x, y, kind, true)`. Nothing is called out in my own
  half for my own baskets (my eyes are on the hoop).
- `'second'` ticks and the horn: mine, from `copy: 'own'`.

### 20.6 The result

On `'over' { sc, w, ot }`:

1. Hold `OVER_CARD_MS` (900 ms, today's constant) with the final LEDs
   showing; `hud.call` in my half: "YOU WIN", "YOU LOSE", or "A DRAW".
2. Dip: the WebGL canvas's opacity goes to 0 over `DIP_MS = 220`. While it
   is black: the one-iPad layout of my own machine (`soloWorld`, the solo
   lane, `makeCamera(cfg, tune, 'solo')`, `view.setScene(geo, cam)` /
   `view.setSolo()`), with my live machine's state (balls where they lie).
   Opacity back to 1.
3. Today's `showOver()` from here on, unchanged in look: the glide to my
   machine's front (`GLIDE_MS`, `frontPose`, `glideCamera`), the display, the
   paper strip, the buttons. Differences: the payout is `payout('hoops', {
   score, baskets, bestStreak, won: w === null ? null : w === me })` from my
   own machine's `round.stats()`; the display reads my score big and under it
   `WIN 34-28`, `LOSE 28-34` or `DRAW 30-30`, with `OT` added when `ot > 0`
   (through `front.js`'s `displayText`, extended); no best score.
4. With reduced motion: a cut for both the dip and the glide (as today).

Each iPad shows its own machine's front, full screen. The other player's
hoop leaves my screen at the dip; by then its LED has shown the final score
for 0.9 s and my own display carries both numbers.

`'phase'` to `'attract'` while the result shows (a rematch, by either
player): `result.hide()`, dip back to the two-iPad layout, coin buttons.

### 20.7 Tickets, Play again, Change game

- The strip is this player's: `o.tickets.strip(o.tickets.whoOf(me, me) ||
  'me', { title: TICKET_TITLE, paper: 'yellow', kind: 'paper' })`.
- The lock (CONTRACT.md 39.3): `waitForTickets(o.tickets, [result.againBtn,
  result.leaveBtn], { before: result.againBtn })` on two iPads. While the
  other player's tickets are still on their strip both buttons are disabled
  and the line reads "Waiting for the other player to take their tickets".
  `result.js` gains `setLocked(locked)` so the front's lit buttons dim with
  them (`btnGlow` low while locked); `play.js` calls it from
  `o.tickets.onLock`.
- **Play again**: either player, once unlocked. `restart()` on two iPads is
  `table.again()`. The host's does it; the guest's asks and shows the notice
  "Starting a new game" until the `state` arrives (a few ms). Both iPads go
  back to attract together; the one who did not press sees its result close
  (its tickets were already taken: that is what the lock is for).
- **Change game**: either player, once unlocked: `o.onLeave` (main.js
  `changeGame()` sends `room`; both go back to the room). No hoops message.
- The menu's New game (main.js asks first when `play.underWay`): `underWay`
  on two iPads is `table.phase === 'round'`; `restart()` as above (a guest's
  `again` during a round makes the host start a new game: `'void' { why:
  'again' }` on both, notice "New game").

### 20.8 The rest of the runner API

- `resize(cw, ch, dpr, cfg)`: lay out again; a host with a `cfg` calls
  `table.requestCfg(cfg, null)`. `'cfg'` from the table (a guest): lay out
  again with `table.cfg`.
- `requestCfg(cfg)` (the gap slider): host: `table.requestCfg(cfg, null)`.
- `setCalib(on)`, `calibOn`: the table's. While on, `hud.seamTarget(x, y,
  size)` from the room lane, as cornhole's: `roomLane.roomToScreen(cfg.W / 2,
  roomLane.L / 2, spot)`, size `cfg.W * 0.32 * roomLane.scale`.
- `setTuning(next)`, `resetTuning()`: host only: saved at once; sent
  (`table.requestCfg(null, saved)`) when the slider has rested and
  `table.phase !== 'round'`, else when the round ends. It starts a new game on
  both. A guest ignores them (main.js hides the menu for a guest).
- `onMessage`, `onPeer`, `sync`, `resync`, `applyState`: the table's.
- `best`, `clearBest`: one iPad only (main.js already hides the menu line).
- `table`, `sim` (`table.own.sim`), `match` (`table.own.match`), `lane`
  (`laneNear`) for `window.__rr`.
- `dispose()`: also `table.dispose()` and the lock's `dispose()`.

### 20.9 `hud.js` changes

```js
hud.setArea({ x, w })                  // the part of the screen this player's HUD lives in (CSS px);
                                       // countdown() and help() centre in it. Default: the whole width.
hud.call(text, x, y, kind, turned)     // turned (default false): drawn half a turn round, for the other player
hud.wait(text)                         // a quiet line where the coin button sits ('' hides it)
hud.seamTarget(x, y, size)             // null hides it; as games/cornhole/hud.js
```

`showCoin`, `countdown`, `help`, `best` keep their signatures. One iPad never
calls `setArea`, `wait` or `seamTarget`.

Done means (D3): `dev/hoops-duo.html` (section 24) plays a whole game on one
screen: coins, countdown, both shooting, the horn, a forced tie into
overtime, the result on both, tickets, Play again by either, a reload of
either frame mid-round; `dev/hoops.html` (one iPad) plays as before; the
three existing hoops tests and `tools/recroom-smoke.mjs` pass.

---

### 20.10 As built (D3, 2026-12-16)

- `hud.wait(text, y)` takes an optional `y`: with no coin button the line sits at 40% of the
  screen's height over the empty ramp (at the coin's spot it covered the balls in the tray).
- A tuning change goes to the other iPad only when the phase and my machine's stage are both
  `'attract'`, 400 ms after the slider rests.
- While the seam target is up, grabs and the coin are blocked (as cornhole).
- The calls for my own baskets show on the other iPad from the replica's `score` event, a few
  milliseconds after the ghost shows the ball drop. "Hot shots" is called in my own half.
- The one-iPad Best corner is hidden on two iPads.
- `front.js` `displayText` takes `r.duo = { me, other, verdict, ot }`. `result.js` has
  `setLocked(locked)`. `play.js` also exposes `strip`, `locked`, `soloShown`, `dipping` (tests).
- `dev/hoops.html?mode=host|guest&link=bc[&chan=][&lat=][&gap=][&auto=hook]` and
  `dev/hoops-duo.html` (two frames head to toe with buttons to cut the link, reload a frame and
  force a tie).
- Seen in headless Chrome on a Mac (two windows over a `BroadcastChannel`): coins, countdown,
  real flicks, the last ten seconds, the horn, the result on both with both scores, tickets, the
  lock, Play again by the guest, a forced tie into overtime, a guest reload and a cut link
  mid-round (the round starts over on both), reloads behind the result. 60 fps on both. Not
  exercised: reduced motion's cuts, two screens of different sizes, a real flick on the guest's
  paper.

---

## 21. The shell (lead)

**`lobby.js`**

- `offered(g)`: the line `if (g === 'hoops') return pick === 'one' && !room;`
  becomes `if (g === 'hoops') return room || pick === 'one';` (two iPads in
  the room, or alone; still not pass and play, still no computer).
- The stamp: `'One iPad for now'` goes; when hoops is not offered (pass and
  play) the stamp reads `'Not pass and play'`, as alley's.
- The card's click: `else if (g === 'hoops') { if (room) callSafe(onPick,
  roomChoice()); else startHoops(); }` (alley's room path).

**`main.js`**

- `const ONE_IPAD_ONLY = {};` so `cleanChoice` accepts hoops from the room.
- `startRunner` needs no change: it already passes `mode`, `cfg` (`ownCfg()`
  for a host, the `cfg` message's `W, H, G` for a guest), `tuning` (the
  message's, for a guest), `send`, `rtt`, `peerPresent`, `tickets`,
  `onNotice`, and calls `play.sync()` and `setCalib(true)` for a host. A
  guest is built by `buildGuest(msg)` from the hoops table's `cfg` message
  (`game: 'hoops'`), then `play.applyState(lastStateMsg)`.
- `frame(now, blocked)`: unchanged; hoops ignores `blocked` for its clock on
  two iPads.
- The `tix` message, `sendTix()`, `booth.setThemOut` and the booth's lock:
  unchanged; hoops uses the lock through `ticketlock.js`.
- Menus: Tuning shows for the host (`isAuthority()`), Gap for the host, Best
  for one iPad only: all as the code already decides. New game asks "Both
  scores go back to 0" when `play.underWay`: already so.
- `onPeer` already forwards `'left'`, `'joined'`, `'rejoined'`; the forwarded
  `sync` already reaches `play.onMessage` on the host.
- Check when wiring: the toast main.js shows on `'left'` and the hoops notice
  do not stack.

**As built (lead, 2026-12-16):** `offered('hoops')` is `pick !== 'pass'`; the card starts the
one-iPad game when the way is one iPad and starts it on both from the room. Checked with two
pages through the real lobby, room, `main.js` and booth over a test-only link (the transport's API
on a `BroadcastChannel`; headless Chrome's two pages did not pair over the public relays): pick
from the room, the seam target, both coins, a round (85 to 27 on both), the ticket lock, Play
again by the guest. The real link between two devices is not checked.

**`index.html`**: nothing. **`sw.js`**: its list names the shell's files
only; nothing. **README / docs**: the test list gains the two new tests; the
PRD's M2 line is ticked when section 26 has been done on real iPads.

---

## 22. Determinism: what was checked, and what must change

Checked in the code and by running it:

- `sim.js` uses only `+ - * /`, `Math.sqrt`, `Math.min`, `Math.max`,
  `Math.abs`, `Math.ceil`. No `Math.random`, no `Date`, no `performance`, no
  trigonometry, no `Math.pow`. All of these are exactly specified by IEEE 754
  and ECMAScript, so two iPads (or an iPad and a Mac) get the same bits.
- Fixed step `DT = 1 / 120`; substeps `ceil(speed * DT / 0.006)` clamped 4 to
  48, from the state alone; balls in array order; contacts in fixed order.
- Inputs (`openGate`, `grab`, `drop`, `shoot`, `reset`) apply between steps;
  `shoot` stamps `b.shot = sim.tick`. The sim never reads a held ball's
  place: `machine.hold()` is drawing only, so holds are not sent.
- `sim.getState()` is `{ tick, gateOpen, balls }` with all 31 fields of each
  ball, the internals included; `setState(JSON.parse(JSON.stringify(...)))`
  carries on identically (the existing test, check "setState(getState())
  with a ball in the air", and re-run here).
- Measured here: `reset()` from a dirty state (163 shots, 12 000 steps) gives
  the same state as a new sim, tick aside, and keeps the tick; the settled
  attract state does not change over 600 steps; `setState` moves the tick.
  One step costs 3.9 microseconds, `getState` plus `setState` 5.
- `rules.js` is pure and counted in ticks; a round's `getState/setState`
  exist; `onScore` counts by `shotTick`, so the horn rule needs nothing new.
- `tuning`: `createSim` keeps its own sanitized copy, changed only by
  `setTuning`; the rules read the live object. Both devices therefore use the
  host's tuning (in `cfg`) and it changes only between games (19.6).
- A shot's numbers come from `throw.js`, which uses trigonometry and the
  screen: they are sent as numbers, never recomputed.

Not yet resumable or repeatable; must change (all in `cab.js`, section 18):

1. The machine's own fields (`stage`, `coinTick`, `gateTick`, `countTick`,
   `lastCount`, `lastSecond`, `wasHot`, `held`) are in no `getState`: new
   `machine.getState/setState`.
2. `coin()` schedules the countdown from the coin's own tick; two iPads need
   it armed separately at a tick both copies know: `machine.count(at, r)`.
3. The machine decides "over" by itself (`match.decide` with one player):
   in a duel it stops at `'wait'` and the table decides.
4. There is no way to replay a logged input on another copy: `machine.apply`
   and `onInput`.
5. `play.js` `advance` caps a frame's catch-up at 3 s and pauses while
   blocked: on two iPads the table steps the machine with no pause and a 60 s
   cap.
6. `createMatch({ players: 2 })` assumes both rounds share one tick line. On
   two iPads each machine has its own line, so each keeps its one-player
   match and the table compares the two `fin` scores. `rules.js` does not
   change.

---

## 23. Tests

### 23.1 `tools/recroom-hoops-duo-test.mjs` (new, package D2)

Shaped like `tools/recroom-alley-duo-test.mjs`: `makeWorld(opt)` builds a host
table and a guest table on a fake clock (frames of 12 to 22 ms from a seeded
generator) and a fake link. The link, per direction: a delay (`lat`, default
40 ms), jitter (0 to `jit` ms more), and with probability `swap` a message is
held one more frame so it lands after the next one. `w.sent` keeps every
message; `w.ev` every event. The guest table is made the way main.js makes
it: from the host's `cfg` message, then `applyState` with the `state` that
followed. Scripted players call `table.coin/grab/shoot/drop` with shots from
a seeded generator (a spread of makes, rim-outs and misses round the
reference shot), up to three shots a second each, two balls in the air at
times.

It asserts:

- **T1, equal scores.** 200 rounds over seeds, `lat` 5 to 120 each way
  (unequal), `jit` 40, `swap` 0.1. Every round ends `'over'` on both;
  `host.result` deep-equals `guest.result`; `result.sc[s]` equals machine
  `s`'s owner's `round.score` and, once the replica has caught up, the
  replica's; no `'desync'` event; no `fix` after the first link-up; at ten
  sampled ticks per round the replica's `hash()` equals the owner's at the
  same tick (the harness records the owner's hashes itself).
- **T2, the horn.** (a) A shot released two ticks before the horn that drops
  after it scores on the owner, on the replica and in the result. (b) A flick
  one tick after the horn leaves no `shoot` input (a `drop` goes out) and no
  points. (c) The `in` of a last-second shot held back 900 ms: the result
  waits for it, the scores are equal, no `'desync'`. (d) Each machine's play
  lasted exactly `roundS * 120` ticks.
- **T3, the start.** With `lat` 40 both ways the two `count` ticks map to
  wall times within 25 ms of each other; with 5 and 120, within 70 ms. The
  host sends `go` only when both machines are in stage `'coin'` and rolled.
  A coin with the peer away is refused.
- **T4, overtime.** Scripts that end level (both players make the same
  library shots; the harness finds makes by search): `go { r: 1 }` is sent
  once; overtime lasts `overtimeS * 120` ticks on each machine; scores carry
  over, streaks restart; a second tie gives `r: 2`; then a winner with `ot:
  2` on both. Level after `MAX_OVERTIMES`: `w: null` on both.
- **T5, reload mid-round.** (a) The guest table is thrown away 12 s into a
  round and a new one built from a fresh `cfg` (the harness calls
  `host.onMessage({ t: 'sync' })`): the host fires `'void' { why: 'reload'
  }`, its epoch grew by one, both machines are in `'attract'`; coins again; a
  whole round; equal results. (b) The same with the host thrown away and both
  rebuilt. (c) A drop with no reload: `onPeer('left')` on both, 2 s of
  silence, `onPeer('rejoined')`: both void, the same epoch on both after, a
  whole round, equal results. (d) Only the guest sees `'left'`: it sends
  `void`, the host follows. (e) A drop while `phase === 'over'`: both keep
  the same result. (f) A guest rebuilt while the host shows a result is
  `'idle'` and cannot coin until `again`.
- **T6, rematch.** `guest.again()` and `host.again()` each give epoch + 1 and
  `'attract'` on both, the machines reset; an `again` during a round fires
  `'void' { why: 'again' }` on both; an `again` with an old `e` does nothing.
- **T7, a hidden tab.** The guest's clock is not ticked for 3 s mid-round (no
  `'left'`): its next `tick()` steps 360 ticks, its horn comes at the right
  tick, results equal; meanwhile `host.far.tick - host.rep.tick <=
  GHOST_MAX`.
- **T8, the ghost.** Throughout T1: `far.tick >= rep.tick`; `far.tick -
  rep.tick <= GHOST_MAX`; with steady `lat` 40 the ghost's tick is within 3
  of the owner's true tick; the replica's hashes are the same with the ghost
  on and with `GHOST_MAX` 0 (the ghost never touches the truth).
- **T9, repair.** The harness overwrites one field of a replica ball
  mid-round: `'desync'`, a `fix`, a `snap`, and within 2.5 s the hashes agree
  again; the result is still equal (it never used the replica).
- **T10, `cab.js` is the old machine.** A machine made with no new options
  and driven by a fixed 60 s script (coin, grabs, shots, a refused late
  flick) reaches a state hash and an event list frozen in the test. The
  worker records them from the function as copied out of `play.js`, before
  adding anything.
- **T11, cfg.** `host.requestCfg({ W, H, G })` mid-round reaches the guest
  and changes no machine; a tuning change is held until the round ends and
  then starts a new game on both with the same tuning on both.

### 23.2 `tools/recroom-hoops-duocam-test.mjs` (new, package D1)

The facts of sections 14 and 15: the warp's identities and continuity, the
visual ramp under a rolling ball, the six seam facts, `pictureMatrix` against
`project`.

### 23.3 Existing

`tools/recroom-hoops-test.mjs`, `recroom-hoops-rules-test.mjs`,
`recroom-hoops-sound-check.mjs` pass untouched (no file they import changes
behaviour). `tools/recroom-smoke.mjs` passes. The trademark scan still finds
the name only in `name.js`.

---

## 24. Dev pages

- `dev/hoops-duo-look.html` + `.js` (D1): two canvases head to toe, 820 by
  1180 each, with a gap the page can vary (the top one turned half a turn by
  CSS). Each is a `createView` drawing `drawDuo` for one device: seat 0's and
  seat 1's. Two `createSim` instances fed by a scripted shooter (no link, no
  table: both canvases read the same two sims). Sliders for the ten `duo*`
  keys, and the solved bridge length shown. Shows fps. This is the page the lead and the owner judge the layout
  on before D3 starts.
- `dev/hoops-duo.html` + `.js` (D3): two iframes head to toe (the top turned),
  each `dev/hoops.html?mode=host` or `?mode=guest` with `&link=bc`;
  `dev/hoops.js` (D3) reads the parameters and builds `createPlay` with a
  `send` over a `BroadcastChannel`, a fake `rtt`, an optional added delay
  (`&lat=80`), and buttons to cut and restore the link and to reload one
  frame. Forced-tie button (both machines' scripted shooters stop).

---

## 25. Work packages

Three packages for workers on disjoint files, and the lead's.

| | Files | Starts | Tests alone with |
|---|---|---|---|
| **D1, the picture** | new `games/hoops/bridge.js`; `games/hoops/camera.js`, `tuning.js`, `view.js`, `machine.js` (and `net.js` only if drawing it moved needs it); new `dev/hoops-duo-look.html`, `dev/hoops-duo-look.js`; new `tools/recroom-hoops-duocam-test.mjs` | now | the camera test; the look page; `dev/hoops-art.html` and `dev/hoops.html` unchanged |
| **D2, the link** | new `games/hoops/cab.js`, `games/hoops/table.js`; new `tools/recroom-hoops-duo-test.mjs` | now, beside D1 | the duo test, headless, all of it |
| **D3, the game** | `games/hoops/play.js`, `hud.js`, `result.js`, `front.js` (`displayText` only); `dev/hoops.js`; new `dev/hoops-duo.html`, `dev/hoops-duo.js` | when D1's and D2's APIs have landed (it can read this contract and start on the HUD and result parts at once) | `dev/hoops-duo.html` in one window; `dev/hoops.html`; the smoke test |
| **Lead** | `main.js`, `lobby.js`, `index.html` (nothing), `docs/rec-room/CONTRACT-hoops.md`, README | after D3 | two tabs, then two iPads |

Order: D1 and D2 together. **Checkpoint after D1**: the lead and the owner
look at `dev/hoops-duo-look.html`. If the look is right, D3. Then the shell,
two tabs, two iPads.

Every existing file that changes, and who changes it:

| File | Who | What |
|---|---|---|
| `games/hoops/camera.js` | D1 | `duoCameras`, own `pictureMatrix` |
| `games/hoops/tuning.js` | D1 | the ten `duo*` keys |
| `games/hoops/view.js` | D1 | `setDuo`, `drawDuo`, `pickDuo`, `setSolo` |
| `games/hoops/machine.js` | D1 | the long cabinet when `geo.bridge` is set |
| `games/hoops/play.js` | D3 | imports `cab.js`; the two-iPad path |
| `games/hoops/hud.js` | D3 | `setArea`, `wait`, `seamTarget`, turned calls |
| `games/hoops/result.js` | D3 | `setLocked` |
| `games/hoops/front.js` | D3 | `displayText` only: the two-player lines of section 20.6 (the one-iPad text unchanged) |
| `dev/hoops.js` | D3 | `mode` and `link` parameters |
| `lobby.js`, `main.js` | lead | section 21 |
| `sim.js`, `rules.js`, `throw.js`, `sounds.js`, `net.js`, `theme.js`, `ballart.js`, `name.js`, `index.html`, `sw.js` | nobody | unchanged |

Another session has small uncommitted edits in `games/hoops/play.js` and
`front.js` today (the paper strip's width); D3 starts from whatever is
committed then.

Between D2 landing and D3 landing there are two copies of `createMachine`
(`cab.js` and the old one inside `play.js`); D3 deletes the old one. T10 pins
the copy to the original.

Riskiest parts, in order:

1. **The look of the long cabinet** (D1). The bridge is an invention: a ball
   crosses about 3 m of drawn ramp in a fifth of a second, and a returning ball
   shoots down it. On paper it matches layout A ("ball crosses the seam");
   whether it reads as one machine is a judgement for eyes. It is isolated:
   only D1's files know about it, and D2 can be finished and tested whatever
   happens to it. If it is disliked the fallbacks are tuning (a shorter
   bridge with a steeper near camera) or another layout from
   `dev/hoops-layout.html`, neither of which touches the link.
2. **The crossing** (D1 and D2 together): the ball must leave one iPad and
   enter the other at the right moment though the two halves of one machine
   are drawn by two devices. The ghost (19.4) and seam fact 4 are the two
   halves of that. Only real iPads show whether it holds on a real link.
3. **Two shadow passes and two machines at 60 fps** on an iPad at dpr 2.
4. **`play.js`** is 1,139 lines with one machine assumed throughout
   (`mach`, one `model`, one camera, the glide). D3 must thread the second
   model and the dip through without disturbing the one-iPad path.
5. **The start moment** depends on `rtt()` being sane; a wrong `rtt` shifts
   the guest's start by half the error. It cannot change who gets how many
   ticks.

---

## 26. What cannot be verified without two real iPads

Said plainly: everything below is untested until two iPads lie end to end.

- Whether the hoop reads as "just past the seam" with real bezels between,
  and whether a shooter can read the LED score and clock on the other iPad
  from where they sit, at that angle, under real light and glare.
- Whether a throw feels like one throw: the ball leaving my glass and
  arriving on the other at the right instant over a real link. In one window
  the latency is zero and both halves share a clock.
- The real link's delay, jitter and `rtt()` between two iPads, and so how far
  the ghost really runs ahead and whether the far picture ever freezes.
- How close the two countdowns and the two horns are in wall time, and
  whether two buzzers from two speakers a few ms apart sound like one.
- Sound in the room: my rim and net sound come from my iPad while the hoop
  they belong to is drawn on the other one.
- Touch on half a screen: flicking in a strip 410 px wide, a thumb or palm
  landing on the other player's hoop next to it, two people's hands near the
  seam.
- 60 fps with two machines, two shadow passes and eight balls on an iPad's
  GPU at dpr 2, and heat over many rounds.
- What Safari on an iPad does to the link when a notification drops down, the
  screen dims or the device locks: whether `'left'` comes, how fast, and how
  often a round is lost to "replayed". If drops without a reload turn out to
  be common, the next step is to let those resume from `snap`s (the pieces
  exist); it is not built.
- Two iPads of different sizes (the strips scale by `cw / W` as the room
  does; the far camera is pinned to the far screen's height in the host's
  px).
- The gap setting: the picture does not use it (section 15); only the seam
  target does.

Two tabs or `dev/hoops-duo.html` prove the protocol, the scores, the phases
and the result flow. They prove nothing in the list above.

---

## 27. Open points, and the lead's rulings (2026-12-16)

Rulings: (1) the cap of three overtimes and then a draw stands, and the owner is told; (2) calls at the hoop on the other iPad stand; (3) to (6) stand as written. Each is cheap to change later.

1. **Endless ties.** The PRD says overtime repeats. Two players who walk away
   at 0 to 0 would loop for ever, so this draft stops after three overtimes
   with a draw (`w: null`, payout `won: null`). The owner may prefer "for
   ever" (set `MAX_OVERTIMES` high) or sudden death.
2. **Calls on the other iPad.** "SWISH" and the points appear at the hoop,
   so on the other player's iPad, turned to face the shooter (20.5). If that
   is too busy next to the other player's tray, drop them and let the LED and
   the sound carry it.
3. **The result is full screen after a dip** (20.6), not a glide inside the
   half. A glide in a 410 px half would need its own front layout.
4. **Any drop before the result replays the round**, even a blip where no
   page reloaded (19.9). Friendlier handling is possible later.
5. **The colours are fixed by seat** (host red, guest blue) on two iPads.
6. **`rimFrac` 0.30** puts the rim a little further past the seam than
   layout A's drawing (28%), and the net's bottom at 23% rather than 11%,
   because the true net is longer than the drawing's. D1 may tune.

## 41. Scenes (Classic, Retro, Cosmic)

See also `CONTRACT-scenes.md` section 2. Three looks for the whole game, picked before the game and
the same on both iPads. Scoring, physics, camera and layout do not change; sounds stay.

**API.** `tuning.js` exports `LOOKS = ['Classic', 'Retro', 'Blacklight']`. `createPlay({ look })`:
an integer 0..2 wins over anything saved. `play.looks`, `play.lookLabel` (`'Scene'`), `play.look`,
`play.setLook(i)` (returns the name, or `''` for a bad index). The old cabinet colour
(key `recRoom.hoops.look.v1`) still works silently on one device (`play.side`, `play.setSide`),
with no menu row. The scene is saved under `recRoom.hoops.scene.v1`. `theme.js` `pickLook(optLook, saved)`
is the start-up rule (tested).

**One scene for both iPads.** The host decides. A guest's `setLook` sends `{ t: 'look', look }`; the host
applies it and tells both tables with its `cfg` message, which carries `look`. `table.js`: `look` state,
`setLook` (host), `askLook` (guest), event `'look'`. The scene is not part of the sim: a change
touches no tick, hash, score or ball (tested, tools/recroom-hoops-duo-test.mjs T12).

**Scene data.** `theme.js` `SCENES[i] = { name, teams, light, mats, hud, fx }`. Classic is today's data
unchanged. Retro: faded brick red and denim blue, wood laminate, yellowed board with a worn target,
chipped rim, grey frayed net, warm tungsten light, a desaturating mix in `finish()`, amber digits.
Blacklight: deep violet, fluorescent pink and cyan machines, glowing board lines, lane marks, cabinet
stripes, carpet ink, net, rim and ball seams; digits stay bright; the ball, rim and net are always lit.

**How it is drawn.** The fragment shaders are functions of the look (`fsMach(look)`, `fsBall(look)`,
`fsNet(look)`, `fsCage(look)`, `ballGlsl(look)`), compiled with `#define LOOK n`. Classic's code is
textually unchanged and the Retro and Blacklight code sits in `#if LOOK == 1/2` blocks, so Classic costs
nothing. The board, panel and marquee textures are painted per scene (`machine.js`
`paintBoardRetro`, `paintBoardUV`, `paintSign` wear). `net.js` encodes the cord id in `uv.x` so Retro can
drop snapped cords. `view.setLook(i)` frees and rebuilds the 4 programs and the 3 look textures (in the
solo set and the duo set), keeping the GL context, meshes, net and balls. The HUD (`hud.js`) takes its
colours from CSS variables set by `hud.setLook`. `front.js`/`cab.js` follow through the same uniforms.

**Cost.** Per scene: 3 painted 1024 px textures (same count as before), no new passes or draw calls,
Blacklight adds a few emissive terms, Retro one desaturation mix. A switch recompiles 4 programs
(`dev/hoops-art.html?churn=45` measured 44 ms median, 102 ms worst on a laptop in headless Chrome with
software GL; an iPad is unmeasured) and does not leak GL objects (counts equal after 45 swaps).

**Dev pages.** `dev/hoops.html?look=N`, `dev/hoops-art.html?look=N` (and a Scene select),
`dev/hoops-duo.html?look=N` with `&askLook=i` / `&hostLook=i` (`&askAt=ms`) and Scene buttons.
`dev/hoops.html?ff=<s>&ffdraw=<s>` runs the game forward before the first picture (the result front).

Note (2026-12-17): the third scene, called Blacklight in the text above, is called Cosmic wherever a player reads it. Its index (2), its saved value and its look are unchanged.

## 42. Styles on two iPads (Own hoop, Flat, One view)

**Superseded on 2026-12-17 by section 43.** Flat and One view are gone; Own hoop became Classic and a 3D view was added, on one iPad and on two. What follows is the record of what was built before.

Built from CONTRACT-scenes.md section 7. On one iPad nothing here exists (`play.styles` is undefined).

### 42.1 The choice
- `tuning.js` exports `STYLES = ['Own hoop', 'Flat', 'One view']`, `STYLE_LABEL = 'Style'`, `STYLE_DEFAULT = 1` and `styleLine(i, underWay)`.
- `createPlay` takes `o.style` (an in-range integer wins over the saved one, key `recRoom.hoops.style.v1`). The play has `styles`, `styleLabel`, `style` (what the table says), `styleShown` (what is drawn now) and `setStyle(i)`.
- The host decides. The `cfg` message carries `style`. A guest asks with `{ t: 'style', style }`; the host answers with a new `cfg`. A bad index is refused on both sides.
- `table.underWay` is true from the coin until the result. A style set while it is true shows from the next game and `setStyle` returns `Style: <name>, from the next game.`; otherwise it shows at once and returns `Style: <name>`.

### 42.2 Flat
Exactly as shipped. The `duo*` tuning defaults are unchanged.

### 42.3 Own hoop
Each iPad shows only its own machine as the one-iPad picture: `soloCamera(w, h, tuning)` (the same as `makeCamera(soloWorld(...), tuning, 'solo')`), the one-iPad touch map and `view.pick`. The replica still runs for the score. The score readout on the wall gets a third unit, THEM, when `view.setOtherUnit(true)` is on (`ledLayout` with `geo.ledOther`); without it the layout is as before. The result glides without the dip. Nothing in the HUD assumes the other machine is visible.

### 42.4 One view
`oneCamera(S, tuning)` in `camera.js` returns `{ cam, len }`: one pinhole camera for the whole strip (both screens and the gap), used as both the near and the far camera.
- Closed form from four pins: the rail's foot at row `H+G+duoOneRailFrac*H` filling `duoOneFill` of the strip width; the rim at row `H-duoOneRimFrac*H`; the bridge length `len` solved by bisection (rounded to 1 cm) so the backboard is `duoOneBoardFill` of the strip width; the pitch is `duoOnePitchDeg`.
- Defaults: pitch 44, rail 0.965, fill 0.95, rim 0.5, board 0.58. The `duoBridge` tuning forces `len` when set.
- `cam.kind` is `'one'`, `cx` is the strip's centre, `cy` is `L/2`. `cam.aimK` (about 0.91) keeps a flick going the same way as in Flat (`throw.js` multiplies the aim by it when present). `flickScale` is `H/L` so the power feels the same.
- The bridge length at 820x1180: G0 3.79 m, G40 3.92, G83 4.06, G160 4.30, G312 4.79. A normal shot crosses the seam 0.40 to 0.45 of the way through its flight; the ball is under the bezels about 2 ticks.
- It is a telephoto camera (the eye is about 7 m up and 4 m behind), so the taper is weak but visible. The backboard is about 0.58 of the strip width, against 0.70 in Flat.
- `view.setDuo` takes optional `H` and `G` because `H` cannot be read from `far.cy` here.

### 42.5 Dev pages and tests
- `dev/hoops-duo.html`: `style=0|1|2`, buttons for the style row, `&askStyle=`, `&hostStyle=`, `&askAt=`.
- `dev/hoops-duo-look.html`: `style=`, `look=`, `flip=1`, `state=tray|seam|seam2|rim`.
- `tools/recroom-hoops-style-test.mjs` covers the rules above (50 checks).

## 43. One way of playing, two views; an honest machine; new rim and roll sounds (as built, 2026-12-17)

The owner, after playing on real iPads: Own hoop is the only two-iPad way that looks good; keep it with two looks, the classic picture and a new 3D one; the ball's gravity, arc and rim bounces felt wrong; the rim sound was wrong; a sea-like hush in Own hoop had to go.

### 43.1 The views
- `tuning.js`: `STYLES = ['Classic', '3D']`, `STYLE_LABEL = 'View'`, `STYLE_DEFAULT = 0`, `styleLine(i)` gives `"View: <name>"` or `""` (no second argument any more).
- On one iPad and on two. `play.styles` and `play.styleLabel` are always defined. `play.style` is the table's on two iPads, the saved one on one; `play.styleShown` is what is drawn. `play.setStyle(i)` applies at once (solo and host save it, a guest asks the host) and returns the line.
- Saved under `recRoom.hoops.view.v1`. The old `recRoom.hoops.style.v1` (Own hoop, Flat, One view) is never read. An out-of-range view, an old 2 included, from storage, `o.style` or a `cfg`/`style` message is refused by `table.js` and the default, Classic, is used.
- A change shows at once on both iPads, mid-round included: only the camera moves, the game is not touched (the dip and "from the next game" are gone).
- Classic is today's one-iPad picture, `soloCamera`. On two iPads it adds the third score unit, THEM (section 42.3), in both views.
- 3D (`camera.js viewCamera(w, h, tuning, 1)`): the same machine and the same pinhole solve, but low and near, as a player stands at the rail: pitch `fpPitchDeg` 8, `fpDist` 0.75 m, the rail at `fpRailFrac` 1.02 (just under the bottom edge, the balls are the foreground), the rim's centre at `fpRimFrac` 0.31. The eye is about 0.55 m over the rail, 0.68 m behind it. The four `fp*` sliders sit in the tuning group "3D view" and move only 3D; the `solo*` sliders move only Classic. A flick is measured the same way in both (screen heights a second), so the same finger gives the same shot.
- Removed: `layoutDuo`, `drawDuo`, the touch halves, the far ghost's drawing and the dip from `play.js`; the two-machine scene from `view.js`; `duoCameras`, `oneCamera`, `crossing`, `referenceShot` from `camera.js`; the long cabinet (bridge branches, lamps) from `machine.js`; every `duo*` tuning key. Left unreachable, not deleted: `games/hoops/bridge.js` (nothing imports it), `table.js`'s far ghost (`table.far`, still run, never drawn), the bridge chevrons in the shader (`param > 0.5` on the ramp, never set), `dev/hoops-duo-look.*` (now a stub that points to the new pages) and `dev/hoops-layout.*` (an old mockup).

### 43.2 The honest machine and real gravity
The old machine was squeezed to 0.85 m with gravity 5.5 m/s^2 and a 77 degree lob, which is why the arc looked floaty and wrong. Now (`tuning.js MACHINE`, the cameras do the fitting):

| | before | now |
|---|---|---|
| ramp end and back wall `rampEndY`, `backY` | 0.85 m | 2.05 m |
| rim `rimY` / `rimR` (inside 30 cm) / `rimZ` | 0.69 / 0.115 / 0.74 | 1.85 / 0.16 / 0.74 |
| gate `gateY` | 0.6 | 1.2 |
| net `netLen` | 0.2 | 0.3 |
| ramp top `rampTopZ` | 0.22 | 0.3 |
| `gravity` | 5.5 | 9.81 |
| `loftDeg` | 77 | 57 |
| `powerCurve` / `aimGain` | 0.5 / 1.0 | 0.35 / 0.3 |
| `rimBounce` / `spinBack` | 0.7 / 6 | 0.6 / 8 |
| Classic camera pitch / distance / rim row | 44 / 1.8 / 0.235 | 20 / 2.2 / 0.18 |

The perfect flick is now 4.72 m/s at 57 degrees, 0.67 s to the rim, a swish (before: 2.95 m/s at 77 degrees, 0.85 s). The sim is unchanged in kind (fixed step, `+ - * /` and `Math.sqrt` only); the duo test's frozen script was frozen again and is the same on every run. The saved sliders key is now `recRoom.hoops.tuning.v2`, so a saved v1 tuning (old gravity and cameras) is left behind.

Measured by `tools/recroom-hoops-shots-test.mjs` (351 flicks through the real finger mapping: speed 0.7 to 1.3 of the perfect flick, angle -12 to 12 degrees, three hand spots; `--root` measures another copy):

| | before | now |
|---|---|---|
| made | 23 % | 26 % |
| clean / in off the rim / in off the board | 1 / 14 / 8 % | 3 / 9 / 15 % |
| out off the rim / air or short | 68 / 8 % | 51 / 23 % |
| made at the right speed (1.0) | 52 % | 78 % |

The window for a make in `recroom-hoops-test.mjs` is now speed -2 % to +3 % and aim within 2 degrees. A known quirk: at 1.10 of the perfect speed nothing goes in (the ball meets the back of the rim and stays out), while 1.15 to 1.25 bank in off the board about half the time.

### 43.3 Sounds (`sounds.js`)
- Rim: a short dull metallic clank. A small rubber ball drives the ring's low modes (about 235 to 700 Hz) and the bracket, so the energy is low-mid, with a brief weak steel edge on top, a little chatter of the bracket and no ring after 150 ms. Harder hits are louder and brighter: the lowpass opens from about 1 to 4 kHz, at most 4.1 kHz. A quick second hit plays the rattle: the ball knocking side to side in the ring, each knock weaker and the gaps shorter.
- The room hush (`noiseBed`, plus its 120 Hz hum) is gone in every scene. `arcade()` is kept as a no-op. The shot's whoosh now uses its own short noise buffer (`air`).
- The roll is rubber balls on wood: a seamless 2 s loop of soft low knocks with no hiss underneath. `play.js` passes `roll(level, speed)`. The level is each ball really rolling on the wood (not in the air, not at rest) adding its speed, times 0.55, capped at 1. The speed is the fastest ball's and sets how fast the knocks come. It is silent when none roll. It is also quieter than before (gain at most 0.25, was 0.38). The canned "four balls down" after the gate is gone: what is heard is the balls really rolling.

Offline analysis (22.05 kHz bakes; band shares by Goertzel power; the decay is from the loudest 5 ms window to the last one above -40 dB):

| sound | length | peak | centroid | <250 / 250-1k / 1-4k / >4k | -40 dB | DC |
|---|---|---|---|---|---|---|
| old rim (3 takes) | 0.55 s | 0.90 | 695-847 Hz | 0 / 70-93 / 7-30 / 0 % | 320-325 ms | 1e-4 |
| new rim (3 takes) | 0.26 s | 0.90 | 352-389 Hz | 9-42 / 51-87 / 4-6 / 0 % | 120-125 ms | 6e-8 |
| old rattle | 0.40 s | 0.80 | 1177 Hz | 0 / 59 / 41 / 0 % | 390 ms | 1e-4 |
| new rattle | 0.36 s | 0.80 | 338 Hz | 5 / 92 / 2 / 0 % | 285 ms | 2e-7 |
| old roll loop | 2.60 s | 0.80 | 203 Hz | 79 / 19 / 2 / 0 % | (loop) | 2e-4 |
| new roll loop | 2.00 s | 0.80 | 209 Hz | 90 / 10 / 0 / 0 % | (loop) | 4e-10 |
| old room bed | 2.60 s | 0.80 | 391 Hz | 61 / 29 / 9 / 1 % | (loop) | 9e-3 |

Nothing clips. The new roll is made of separate knocks: 42 % of its 5 ms windows are under half its rms, where the old noise loop had 27 %. These limits are checked in `tools/recroom-hoops-sound-check.mjs`. The rim must have its centroid between 220 and 520 Hz, more than 85 % of its energy under 1 kHz, 1 to 12 % at 1 to 4 kHz, -40 dB within 180 ms, no ring after 150 ms, no DC and no clipping. The roll must have its centroid under 320 Hz, no hiss and more than 35 % quiet windows. The room hush must play nothing. Nobody has listened to any of this: it was judged by numbers only.

### 43.4 Tests and dev pages
- `recroom-hoops-style-test.mjs` was rewritten for Classic and 3D. `recroom-hoops-duocam-test.mjs` (the name is kept) now tests both cameras and freezes them. `recroom-hoops-shots-test.mjs` is new. The frozen values in the duo, sound, main and rules tests were updated.
- `dev/hoops.html?skipcoin=1&auto=1&ff=6&style=0|1&look=0|1|2` gives a fixed state of either view in any scene. `dev/hoops-duo.html` has Classic and 3D buttons for the host and the guest. `dev/hoops-sounds.html` has no hush switch and has a slider for the number of balls rolling.
- The marquee's word (`paintSign` in `machine.js`) is shrunk until it fits between the two stars with a gap, so "POP-A-SHOT" is whole in every scene.

## 44. The ball leaves from under the finger (as built, 2026-12-19)

The owner, after playing the 3D view on real iPads, one and two: "Also in 3d basketball make sure the basket ball is being thrown from the finger of the user", then "Sometimes it looks like it's being thrown from the right of the screen instead of right from where the finger throws thrown".

### 44.1 What was wrong (measured with real PointerEvents 16 ms apart in the real runner, 820 x 1180)
Until now `throw.js` put the held ball on the level plane z = handZ (0.3 m) under the finger, clamped to `y <= holdMaxY` (0.2 m), and `launch()` sent the shot from that plane point at handZ. `play.js` drew the ball somewhere else: on the finger's sight line at that depth, its height clamped to 0.55 m. Three causes came out of that, the last one shared with Classic:

| cause | where | what the player saw |
|---|---|---|
| 1. The hold plane is nearly edge on from the low 3D camera. Its depth limit (0.2 m) is reached at screen y 730; its horizon is at screen y 446 | `throw.js place()` | above y 730 the ball stops going up the machine and only rises on the sight line; above y 446 it stops rising at all (drawn height capped at 0.55 m) and stops following the finger sideways (`place()` fails and nothing moves). With the finger at the hoop's height (y 342) the ball sat 1.0 to 2.9 drawn radii below the finger |
| 2. Near and past that horizon the plane point runs off to tens of metres, so its x is clamped to a side wall; above the horizon the last such point stays | `throw.js place()` | every long flick (24 of 24 in the measurement) started its flight at the side wall on the hold row, screen (126, 730) or (694, 730): 3.9 to 5.6 radii from the lift point, left or right by which side of the middle the finger crossed the horizon. A flick straight up the middle (lift at 427, 342) flew from (694, 730): "from the right of the screen". Even short fast flicks lifted above y 730 started 0.4 to 1.0 radii aside |
| 3. The shot left from the plane point at handZ, never from where the ball was drawn | `throw.js launch()`, `play.js onHold` | in both views the ball jumped at release. Classic: every shot left from screen y 856 (the hold row at handZ): short flicks 0.5 to 1.4 radii from the lift point, long ones 8.4 to 8.7 radii (the ball was drawn at y 648, the shot left from y 856) |

Two iPads add no cause of their own: each seat's machine is drawn by the same one-screen camera, centred on its own screen. Measured on a real pair of tabs before the change, both seats: the same wall starts as on one iPad (host and guest each 6 of 6 long flicks, 3.9 to 4.7 radii, from (126, 730) or (694, 730)). Pick-up was always exact under the finger in both views (the ball snapped there, up to 1.3 radii, when the touch was beside its centre). A resting palm or second finger, a touch beside a ball, a flick while balls roll back and quick flicks in a row added nothing.

### 44.2 What changed
- `throw.js` now owns the held ball's whole place, `(x, y, z)`, and the shot leaves from exactly there: `onHold(x, y, z)` is where the ball is drawn, `launch({ x, y, z, power, aim })` and `perfectSpeed(geo, tuning, x, y, z)` take the real height (z left out is handZ, so the dev robot, the duo test's frozen script and the shots test are unchanged to the bit). `play.js` only passes the grabbed ball's resting place to `down(u, v, tMs, ball)` and draws what `onHold` gives (its `onRay` is gone).
- Classic: the carry is what it was (depth from the plane at handZ up to 0.2 m, the ball drawn on the sight line, its height clamped to 0.55 m); only the shot now leaves from the drawn ball.
- 3D (`cam.view === 1`): the ball is always on the finger's sight line. Its depth is where it lay while the finger is low, and goes smoothly (smoothstep of the screen row, from the ball's own row to the rim's row) up the machine to `HOLD_FAR_Y` 0.5 m as the finger rises to the rim's row: the ball rises with the finger to the top of the screen, gets smaller as an arm pushes a shot out and leaves the hoop in sight (drawn radius 110 px in the rack, 87 px at mid screen, 79 px at the hoop's height, at 820 x 1180). It comes nearer the camera along the same sight line only to stay inside the side walls (`|x| <= halfW - ballR - 0.001`), over the floor, over the rail where it would overlap it, and never in front of the rail's front face (y >= -0.04). At pick-up it eases from where it lay to under the fingertip over the first ball radius of travel, so a touch beside the centre makes no jump. Release heights run from 0.09 m (a flick from the rack) to about 0.9 m (the top of the screen).
- `loftAt(geo, tuning, x, y, z)`: from handZ the loft is `loftDeg` exactly. From higher, the same 57 degrees would send the arc into the net roof (wall z 1.45 m: from 0.75 m nothing went in) and the make window would shrink, so `tan(phi) = tan(loftDeg) - 1.5 (z - handZ) / R`, clamped to 25..80 degrees (2 would keep the perfect shot's angle into the rim; 1.5 was measured to keep the make rate flat: 46.2 / 46.2 / 47.3 / 47.6 / 47.3 % from 0.30 / 0.45 / 0.60 / 0.75 / 0.88 m, for flicks 0.8 to 1.2 of the perfect speed and -6 to 6 degrees).
- Two iPads: the shot message already carried the whole shot (`{ x, y, z, vx, ... }`); the guest's sim takes it as the host's does. Nothing in `table.js`, `cab.js` or `sim.js` changed.

### 44.3 Numbers
Harness (in the page, real PointerEvents 16 ms apart; flicks from each rack ball, straight up, up-left, up-right, short (0.22 screen) and long (to the hoop's row), at 0.8 and 1.3 of the perfect flick speed, plus a slow carry then a flick; distance from the lift point to the ball as drawn at the lift and to the shot's start, in drawn radii):

| | before | after |
|---|---|---|
| 3D 820 x 1180, 39 flicks | long flicks 3.9 to 5.6 R from a side wall; short 0 to 1.0 R | 0.00 R for every lift point on the screen; 4 lifts past the screen's edge 0.2 to 0.95 R (the ball stops at the side wall, itself at the screen's edge) |
| 3D 744 x 1133 | (old rule, node) up to 4.5 R | 33 at 0.00 R; 6 lifts past the screen's edge 0.37 to 0.80 R |
| 3D 1024 x 1366 | (old rule, node) up to 4.5 R | 37 at 0.00 R; 2 lifts past the edge 0.52, 0.54 R |
| 3D 390 x 844 | (old rule, node) up to 4.35 R | 35 at 0.00 R; 4 lifts past the edge 0.49 to 0.75 R |
| 3D, a real pair, host and guest, 9 long flicks each | 3.9 to 4.7 R from a side wall (6 each) | 0.00 R (one guest lift past the edge 0.52 R); final scores the same on both tabs, twice (one game went to three overtimes) |
| 3D specials: palm resting on the rack or mid screen, touch 0.9 R beside the centre, three quick flicks, a flick while balls roll back | | 0.00 R; the beside touch makes no jump; a touch 1.6 R beside takes no ball |
| Classic 820 x 1180 | start 0.5 to 1.4 R (short), 8.4 to 8.7 R (long) | start is the drawn ball, 0.00 R from it; short 0.00 R from the lift; long 5.2 to 6.6 R (Classic's own carry still stops the ball at screen y 648) |

Fair (`tools/recroom-hoops-hand-test.mjs`, 945 flicks a row: from the three rack balls, three directions, speed 0.8 to 1.2 of the perfect flick, angle -6 to 6 degrees; the shots test's three hand spots at handZ make 48.3 %):

| | before | after |
|---|---|---|
| 3D, short flicks | 48.1 % | 45.6 % (release 0.27 m) |
| 3D, to the hoop's height | 45.8 % (from the walls) | 47.3 % (release 0.60 to 0.64 m) |
| Classic, short | 46.9 % | 47.1 % |
| Classic, to the hoop's height | 46.0 % | 50.6 % (release 0.55 m) |

The perfect-speed flick goes in from every one of these places. `recroom-hoops-shots-test.mjs` is unchanged (26 % made, 78 % at the right speed): it shoots from handZ. Pop-A-Shot has no computer opponent (`LEVELS` in `tuning.js` is not used), so there is no per-level make rate to compare; the dev robot (`dev/hoops.js`) shoots from handZ as before.

### 44.4 Tests
- New `tools/recroom-hoops-hand-test.mjs`: the carry through the real thrower and the real cameras at 820 x 1180, 744 x 1133, 1024 x 1366 and 390 x 844 (3D: no jump at pick-up, under the finger from the rack to the top of the screen across the machine, a touch beside the centre eases in); every flick leaves from under its lift point; `launch` without z is unchanged; the make rates above.
- `recroom-hoops-rules-test.mjs`: the hold's height is read on the sight line; the power checks pass the shot's z to `perfectSpeed`. `recroom-hoops-style-test.mjs`: "the same flick, the same shot" now compares power (speed against the perfect shot from the shot's own place) and where it crosses the rim's plane, since the two views let go at different heights.

### 44.5 Not done
- Classic's carry still leaves the ball behind a finger that goes higher than screen y 648 (5 to 7 radii at the hoop's row), as it always did; the order was to keep Classic's look. The 3D hold would fix it if wanted (`place3d` for both views).
- Nothing here was tried on a real iPad.

## 45. Cosmic made over, and the bonus ball's looks (as built, 2026-12-23)

The owner asked for Pop-A-Shot's Cosmic scene to get the nebula and galaxy treatment of Air Hockey's, for balls that look real, and for one special ball. Looks only: no score, physics, camera, tick or hash is changed by what this section describes. (The bonus ball's extra point is separate work, in `rules.js` and `cab.js`; the view only reads `BONUS_BALL` from `tuning.js`.)

### 45.1 What is drawn
- **The sky** (`games/hoops/cosmic.js`): a nebula painted once on the GPU when the scene is picked, a spiral galaxy (Air Hockey's own `paintGalaxy`, from `games/airhockey/scenes/cosmic-sky.js`) used twice, once behind the backboard and once overhead where the ramp and the balls reflect it, and two layers of stars from a cheap hash. It drifts slowly. A shooting star crosses every 11 seconds.
- **The machine**: a glass backboard with the galaxy behind it, neon tubes with a real falloff for its border and target, a black mirror ramp with inlaid neon lane lines that reflects the board, the rim, the digits, the sky and the balls, gunmetal posts with a tube on each, a net of glowing fibre, a black glass floor with a grid.
- **The regular balls** (`COSMIC_BALL_GLSL` in `ballart.js`): dark indigo rubber with raised pebbles, a nebula print that glows only where the UV lamp falls on it, thin light pipes in the channels, magenta and cyan light from the two sides. Each ball has its own piece of the print and its own seam colour.
- **The bonus ball**: in Cosmic, clear glass with a galaxy turning inside it, lit core, stars at two depths, etched seams, and it lights the surface beside it. In Classic, a red, white and blue money ball: same rubber, pebbles and channels, only the panel colours differ. In Retro, the same ball faded to red, cream and washed blue with that scene's wear.
- **Hot seconds**: the board's border, the nebula and the galaxies warm to orange and gold. The balls keep most of their own colours.

### 45.2 Cost
- No new render pass and no new draw call. Two textures while Cosmic is on, about 14 MB with mipmaps; both are freed when the scene changes (`hoops-art.html?churn=45`: equal counts).
- One frame at 1640 x 2360 on the build Mac, tray scene, 200 draws: Cosmic was 3.5 ms and is now about 5.9 ms. Classic (3.5 to 3.7 ms) and Retro (5.1 to 5.2 ms) did not move.
- Cosmic redraws at about 30 frames a second when nothing moves, so the sky drifts; the other scenes still sleep. Not with reduced motion on.
- Classic and Retro pay one branch on the ball's id.

### 45.3 Not verified
- Nothing here ran on an iPad: neither the frame rate, the heat nor the battery cost of the 30 fps idle redraw.
- Movement (spin, drift, the shooting star) was judged from still frames only.
- The service worker needs no new entry (lead, 2026-12-23): `games/hoops/cosmic.js` is a static import of `main.js` through the view, so one online visit stores it, and `games/airhockey/scenes/cosmic-sky.js` is already in `CORE`. Offline use itself was not tried.
- The set-up screen's Cosmic picture (`setup-art/hoops-cosmic.jpg`) was retaken from the new look by the lead, at the old picture's framing.

## 46. The bonus ball (as built, 2026-12-23)

The owner's decision (2026-12-23): one ball on every machine is a bonus ball worth 1 extra point, in all three scenes. A scene still never changes the score.

**The rule.** On every machine the ball with id `BONUS_BALL` (0, in `tuning.js`) is the bonus ball. A machine has four balls, so it is one in four. A basket made with it is worth `bonusBall` (1) extra point, on top of the normal or hot-seconds value and the lit-rim bonus. It applies on one iPad and two, in the round and in overtime, and in all three scenes; the rule never reads the scene. `bonusBall: 0` switches it off and gives the old scores. There is no Tuning-panel row.

**API.** `round.onScore({ shotTick, swish, bank, bonus })`: `bonus` says the bonus ball made the basket. The verdict is `{ points, hot, lit, streak, bonus }`, where `bonus` is true only when extra points were given. The round has a new field `bonuses` (bonus baskets so far), last in `FIELDS` and included in `stats()`, `getState()` and `setState()`. `cab.js` is the only caller and passes `bonus: e.id === BONUS_BALL`.

**The player is told** with a "Bonus ball!" call after the `+N` call, a short chime (`sounds.bonus()`), and a sentence on the first-shot help line ("The bonus ball scores 1 extra."). The result screen does not show the count.

**How it looks** is in section 45: red, white and blue in Classic, the same ball faded in Retro, clear glass with a galaxy inside in Cosmic (`ballart.js`, keyed on `BONUS_BALL`).

**Two iPads.** No new message. Every copy of a machine takes the ball id from its own sim, so the driver, replica and ghost score the same basket the same way. `bonuses` is part of the round state, so it travels in a snapshot and is covered by the state hash. Both iPads need the same version of the code. Tests: T13 in `tools/recroom-hoops-duo-test.mjs` and the bonus-ball cases in `tools/recroom-hoops-rules-test.mjs`. The frozen recording (T10) runs with `bonusBall: 0` so its old hashes still hold, and a second run checks the score rises by exactly the number of bonus baskets.

**Side effects.** Best scores and ticket payouts can come out slightly higher than before; the ticket rules are unchanged.

**Checked (2026-12-23):** all eight hoops test files and the smoke test; one live Cosmic round in headless Chrome on a Mac GPU, where the robot's bonus basket showed "+4" and "Bonus ball!" at 60 frames a second with no page errors. **Not verified:** the chime by ear, real iPads, Safari.

## 47. The Cosmic sky moves (as built, 2026-12-24)

The owner, of every Cosmic scene: "let's have the nebula, galaxies, and shooting stars animate a bit to make it look more interesting. Enough to notice it. Feel free to push it a bit for effect - we can always dial it down later if we find it distracting." This replaces section 45's drift (one galaxy turn in about nine minutes, a shooting star every 11 s).

- **One number:** `cosmic.js` exports `COSMIC_MOTION` (1 as shipped, 0 still, 2 double). Reduced motion (`model.reducedMotion`) is still.
- **Nebula:** churns like smoke by reading the painted texture at coordinates that move, cross-faded; brightness 15% up and down over 9.5 s. No noise is worked out per frame.
- **Galaxies:** the backboard's turns once in 46 s, the ramp's in 58 s; the inner part runs ahead, and the core glows every 6.5 s.
- **Stars:** a fifth twinkle; two nearer layers drift against the far one.
- **Shooting stars:** about every 5.5 s (gaps of 1 to 12 s), a big slow one every 30 s. They cross the board, the open sky or the ramp's reflection and dim behind the hoop's opening.
- Only `cosmic.js` changed. `makeCosmicTextures(kit)` and its two textures are as before (Ping Pong uses them).

**Checked (2026-12-24, builder):** all eight hoops test files and the smoke test; both views and the two-device page in headless Chrome with no errors; `COSMIC_MOTION` 0, 1 and 2. A frame cost 0.1 to 1.5 ms more than before, measured on a Mac at load 200 to 400, so 60 frames a second is not proven. **Not checked:** an iPad, Safari, a hidden page.

**Known weak points:** in First person the backboard galaxy is small, so its turn shows less. Balls do not reflect shooting stars, and the glass ball's nebula drifts without churning.

