# Rec Room: Skee Ball in real 3D ("skee3d"). Interface contract

The owner, 2026-12-16: "Let's do the full rebuild and have it be an option in settings to use it.
Make the current live version be the default, but allow me to test it by going into settings of the
game." And: a choice of views (the top-down view of today, or "first person standing at the lane"),
"fun cinematic ball follows for replays", and "all the cool things we can do to make Skee Ball an
even better game". Asked, the owner chose: start **standing at the lane**; the cinematic replay
**only for 100s**; all four extras (**live ball camera, lit rings and marquee, streak bonuses, aim
and spin**); **one device first**.

The current game (`games/alley/`, 2D, top-down) is not touched by this work and stays the default.

## 0. What the lead decided

- **Where it lives.** `public/recroom/games/skee3d/`. It may import, read-only, from `../alley/`:
  `name.js` (the name lives only there), `rules.js` (`createGame`, nine balls), `sounds.js`.
- **How it is chosen.** One device, on your own (Skee Ball has no computer and no pass and play). A
  row in the game's corner menu, "Machine: Classic | 3D (new)", saved in `localStorage`
  `recRoom.alley.machine` (`'classic'` default, `'3d'`); choosing the other starts a fresh game on
  that machine. Two iPads always play the classic machine. Lead: `main.js`, `index.html`.
- **Views.** `'stand'` (the default: standing at the lane, looking up it at the target board),
  `'top'` (straight down, composed like today's game), `'ball'` (the live ball camera: the throw is
  made in the stand view, then the camera rides low behind the ball up the lane and over the hop,
  and comes back when the ball has dropped). A view button on the HUD steps through them; the choice
  is saved in `recRoom.skee3d.view`. Reduced motion: the ball camera is not offered.
- **Replay.** Only for a 100: when a ball drops in a 100 pocket, about 2.5 s of slow motion from a
  cinematic camera (low behind the ball off the hop, swinging round to look down into the pocket as
  it drops). Tap anywhere to skip. Reduced motion: no replay. Played back from recorded ball states,
  not re-simulated.
- **Lights.** A ring's trim lights when a ball drops in it; the marquee's bulbs chase; the room dims
  for the last ball; a 100 gets a light show. Lights are real emissive geometry in the scene.
- **Streaks.** The score is as ever: nine balls, the sum of the rings (the high-score table stays
  honest and comparable). A **run** is consecutive balls of 40 or better. A run of three calls "HOT
  HAND" and pays 3 extra tickets; every further ball in the run pays 2 more. A ball under 40 ends it.
- **Aim and spin.** A flick up the lane rolls the ball. Where the flick starts and its direction
  aim it. A flick whose path bends puts side spin on the ball: it curves on the lane and can bank
  off a rail. A straight flick has no spin (a dead zone on the bend), so the simple roll stays simple.
- **Best scores.** Its own: `recRoom.skee3d.best` (the physics differ from the classic machine).
- **Tickets.** One for every 30 points as on the classic machine, plus the streak tickets. Paper
  `'buff'`, title from `../alley/name.js`. At game over the camera glides to the machine's front and
  the strip prints from its dispenser (CONTRACT.md 39.1's front, shared with the classic game once
  worker S has built it; the lead decides the seam when S reports).
- **Not in this build.** Two iPads; the computer; pass and play.

## Rules for everyone

No libraries, no build: ES modules, hand-written WebGL2 on `gl/kit.js` (as `games/hoops/`). Modules
that hold maths, physics or rules are pure and import under node; they touch `document` only inside
functions. Metres, seconds, kilograms, radians. Deterministic: a fixed step and a seeded generator,
never `Math.random` or the clock inside the sim. 60 fps on an iPad. Tall phones are first-class
(CONTRACT.md 38.2). Do not edit files outside your package; do not commit.

## Files

| file | package | what |
|---|---|---|
| `tuning.js` | G | the machine's geometry and the physics numbers |
| `camera.js` | G | cameras for each view, the screen mapping, tallness |
| `sim.js` | A | the ball physics (A also owns `tuning.js` from here on) |
| `rules.js` | A | the game: balls, score, runs, tickets, best |
| `throw.js` | A | a flick → a launch (speed, direction, spin) |
| `machine.js`, `view.js`, `theme.js`, `lights.js`, `ballart.js`, `front.js` | V | the 3D machine, its front, room, balls, lights |
| `replay.js` | P | recording and the 100's replay camera |
| `hud.js`, `play.js` | P | the HUD and the runner (`createPlay(o)`, as `games/hoops/play.js`) |
| `dev/skee3d.html`, `dev/skee3d-art.html` | P, V | harness pages |
| `tools/recroom-skee3d-*.mjs` | each | node tests |

## 1. Frames and units

The machine's frame: **x** to the player's right, **y** up the lane away from the player, **z** up.
The origin is on the lane's surface, on its centre line, at the lane's near end (the player's end).
The floor is at `z = -floorDrop`. A ball's position is its centre.

## 2. `tuning.js` (package G)

```js
export const TUNING = { ... };               // every number below, plus the physics numbers of section 4
export function sanitizeTuning(obj) {}       // clamps, fills defaults (as games/hoops/tuning.js)
export function geometry(tuning = TUNING) {} // → GEO, frozen, everything the sim and the view need
```

A real alley, at about its real size:

| what | value |
|---|---|
| ball radius `ballR` | 0.040 |
| ball mass | 0.26 |
| lane | x ∈ [−0.26, 0.26], y ∈ [0, 2.30], z = 0 |
| foul line | y = 0.50 (the ball must leave the hand before it) |
| side rails | inner faces at x = ±0.26, tops at z = 0.11, 0.06 wide; they run to the board's sides |
| the hop (ramp) | y ∈ [2.30, 2.62]: a circular arc tangent to the lane, leaving at about 32° at a lip z ≈ 0.10 |
| the gutter | y ∈ [2.62, 2.70], below the lip: a ball that falls in comes back to the hand, not played |
| the target board | a plane, near edge at y = 2.70, z = 0.03, tilted up 24° toward the far end (42° was the first draft: the ball then met the board a hand's breadth past the lip and reached no cup); x ∈ [−0.37, 0.37]; 0.98 long up the slope |
| board walls | side and top walls 0.12 above the board; a net cage over it (a soft ceiling 0.55 above the board) |
| floor drop | 0.80 |
| hood and score glass | above the board's far end (the view's; give its box) |

**The rings.** The same board the owner knows: port the layout of `games/alley/tuning.js`
`alleyGeometry` (the 10 horseshoe with its hole, the 20 ring holding the 20 hole and the 30 and 40
cups up its middle, the 50 cup above, the two 100 cups in the top corners; `cupRatio`, `wallK`, the
gaps) into board coordinates in metres, scaled so the ball is 0.040. `GEO.board` gives the plane
(`origin`, unit vectors `u` across, `v` up the slope, `n` the normal) and `GEO.rings` is a list of
`{ id, value, shoe?, c: [u, v], R, wallH, wallT, hole: { c: [u, v], R } }` in board coordinates,
plus `GEO.toBoard(p)` / `GEO.fromBoard(u, v, h)`. Check with a test that nothing overlaps, every
hole is inside its ring, and a ball fits where today's layout lets one pass and not where it doesn't.

`GEO` also names: `lane`, `rails`, `foulY`, `hop` (arc centre, radius, lip point, exit angle),
`gutter`, `walls`, `cage`, `floorZ`, `hand` (where the next ball waits: on the lane's centre line
at y = 0.16) and `rack` (where the balls left wait, in the ball return on the right).

## 3. `camera.js` (package G)

As `games/hoops/camera.js` (read it; `soloWorld(h, w)`, `tallness(cfg)`, `poseCamera`, `project`,
`unproject`). One world for one device: `soloWorld(viewH, viewW)` → `{ W, H, tall }`.

```js
export const VIEWS = ['stand', 'top', 'ball'];
export function viewCamera(view, world, geo) {}      // the fixed camera of 'stand' and 'top'
export function ballCamera(world, geo, ball, prev, dt) {}  // 'ball': smoothed chase camera
export function project(cam, x, y, z, out) {}        // → screen px
export function unprojectToPlane(cam, sx, sy, plane, out) {} // screen px → a point on a plane
export function blendCamera(a, b, t, out) {}         // for the view change and the glide
```

- **stand**: an adult at the lane: the eye about 0.75 above the lane and 0.55 behind its near end,
  pitched down so the ball in the hand is at the bottom of the screen and the whole target board,
  with its hood, is in the upper part. On a tall phone the picture takes the screen's shape and the
  lane fills the height; on an iPad the frame is 820:1180 and wider.
- **top**: straight down (a perspective camera high above: the classic game's composition, near end
  at the bottom, board and score glass at the top), fitted to the screen.
- **ball**: starts from the stand camera at the release, then eases to 0.16 above and 0.42 behind
  the ball, looking ahead of it; critically damped so it never snaps; never passes through a rail,
  the hop or the board; lets the ball go when it drops into a ring and eases back to stand.
- A view change blends over 0.5 s. Test (`tools/recroom-skee3d-geo-test.mjs`): in every view at
  390 × 844, 820 × 1180 and 1180 × 820 the hand ball, the foul line and every ring are on screen;
  project and unproject agree.

## 4. `sim.js` (package A)

A fixed step of 1/240 s. `createSim({ geo, tuning, seed })` → `{ balls, step(dt) → events, roll(launch),
state, load(state) }`. One ball in play at a time (nine a game); a rigid sphere with linear and
angular velocity. On the lane: sliding and rolling friction (spin about z curves the path until the
ball rolls true), rails with restitution. The hop: the arc, then free flight. The board: a tilted
plane the ball lands on, bounces a little, and rolls down; ring walls are upright cylinders with a
rounded top (a ball can sit on a rim, rattle and fall either way); a ball whose centre is inside a
hole's radius less a margin, and low, drops. Walls and the net cage keep it on the board. A ball
that does not clear the hop falls in the gutter and comes back (`'back'`: not played).

Events: `{ t: 'rail' | 'hop' | 'land' | 'rim' | 'wall' | 'net' | 'drop' | 'back', speed, ring?, value?, p }`.
Every ball ends in `'drop'` or `'back'` within 12 s. The test proves: determinism; no tunnelling at
any launch the throw can make; no ball lost; a table of launch speed and aim → ring that is sensible
(a centred roll of the right speed finds the 40 or 50; too soft comes back or finds the 10; the
100s need aim and are hard but possible; spin curves the ball the right way).

## 5. `rules.js` and `throw.js` (package R)

`rules.js`: `createGame()` over `../alley/rules.js`'s nine balls: `score`, `left`, `runs`
(`run`, `best run`), `onDrop(value)` → `{ value, run, hot }`, `over`, `payout()` →
`{ total, lines }` (tickets; lines such as "13 for 400 points", "5 for a hot hand"), `best` read and
written at `recRoom.skee3d.best`.

`throw.js`: `createThrow({ world, geo, tuning })` with `down/move/up(x, y, tMs)` → `null` or
`{ pos: [x, y, z], vel: [x, y, z], spin: [x, y, z] }`, in the view in use (`setView`). The ball is
picked up near the hand ball; it follows the finger across the lane before the foul line; the
release is the flick's speed over its last 80 ms, mapped so that a comfortable flick (about 250 px in
120 ms on a phone, more on an iPad: scale by the screen) reaches the 40, and a foul (carried over
the line) is no throw. Bend in the path → side spin, with a dead zone. Test: the mapping table at
phone and iPad sizes, the dead zone, the foul.

## 6. The view (package V)

The whole machine as real geometry from `GEO`: the lane (worn maple), rails, the hop, the board
with its rings (walls with trim that can light), holes with depth, nets, the hood with a lit score
display and the marquee with chasing bulbs (the name from `../alley/name.js`, the room's own
lettering), the ball return with the waiting balls, the cabinet's sides and front down to the
floor, the arcade carpet and a dark room with a few neon cabinets as in Cornhole's arcade.
Weathered: chipped enamel, scuffed kick plate, worn lane where balls land. Balls are turned wood
that visibly roll (`ballart.js`). Shadows under the ball on the lane and the board. `view.draw(cam,
state, lights)`; `lights.js` keeps the lamps (`ring(id)`, `marquee`, `dimRoom`, `show100()`) and
steps them. DPR capped; no allocation per frame.

## 7. `play.js`, `hud.js`, `replay.js` (package P), and the shell (lead)

`createPlay(o)` with the same `o` and the same returned object as `games/hoops/play.js` (read it;
`main.js` treats both alike): canvas, input, the loop, the HUD (score, balls left, the last ring,
the run, the view button, "HOT HAND"), sounds (`../alley/sounds.js`, with new calls only where
needed), the 100's replay, the glide to the front and the tickets (`o.tickets`), `dispose()`.

## 8. As built so far

**Package G (2026-12-16): `tuning.js`, `camera.js`, `tools/recroom-skee3d-geo-test.mjs` (157 checks).**
`GEO` as section 2 lists it, plus `hopZ(y)` → `{ z, slope }`, `planes` (`lane`, `board`, ready for
`unprojectToPlane`), `hood`, `camera` (the cameras' numbers). The camera object is
`{ kind, W, L, F, cx, cy, pitch, ex, ey, ez, f, u, r, tall, rig }` with full 3D `f`, `u`, `r`;
`pictureMatrix(cam, near, far, out)` gives the clip matrix that agrees with `project`. The stand eye
is fitted, not set: about 1.6 m behind the near end and 1.0 m up on an iPad, 2.0 m and 1.15 m on a
phone, so that the rails' near ends, the hand ball and the whole board are in the picture. The
waiting balls (`GEO.rack`, x = 0.47) may be cut by a phone's right edge: the HUD counts them.

**The sim's shape (for V and P, before A has written it).** `sim.ball` is `null` or
`{ p: [x, y, z], v: [x, y, z], w: [x, y, z], q: [x, y, z, w], state: 'lane' | 'air' | 'board' | 'drop' | 'back', ring: id | null }`
(`q` the ball's orientation, `w` its angular velocity). `sim.roll({ pos, vel, spin })`,
`sim.step(dtSeconds)` → the events of the whole fixed steps taken (a reused array), `sim.alpha` the
fraction of a step left over, for drawing between steps.

**The view's scene (V defines the rest).** `view.draw(cam, scene)` with
`scene = { balls: [{ p, q, wood? }], waiting: n, score, ballsLeft, time }`; the lamps are told
through `lights.js`. The front follows `games/hoops/front.js`'s shape (`FRONT`, `frontPose`,
`glideCamera`, `slotPoint`, `buttonFace`, a painted display) so the runner can glide and print as
`games/hoops/play.js` does. It is skee3d's own front; sharing one with the classic game can come later.

## 9. As built (2026-12-16)

- **The switch.** `main.js` keeps `recRoom.alley.machine` (`'classic'` by default, `'3d'`). The game's corner menu
  shows a row "Machine: Classic | 3D (new)" only for one person alone on one device (`machineChoice`); two iPads,
  the computer and pass and play always get the classic machine. Choosing the other machine starts a fresh game on
  it. `games/skee3d/play.js` is fetched with `import()` the first time it is wanted; if it will not load or start
  (no WebGL2), the classic machine plays and the row goes away for the visit. The Tuning row is hidden on the 3D
  machine (its numbers are the dev page's business).
- **The hop** leaves at 45 degrees (package A): at the first draft's 32 the rings came in no order. The lip is at
  z = 0.1325 and the rails rise with it.
- **The runner** (`play.js`) has the shape of `games/hoops/play.js`. Views `stand | top | ball` at
  `recRoom.skee3d.view`; the best score at `recRoom.skee3d.best`; a replay only for a 100; a hot hand pays 3 tickets
  on the third ball of a run of 40s or better and 2 on each after.
- **Not done:** two iPads; the classic and 3D machines sharing one front; real-device checks.
