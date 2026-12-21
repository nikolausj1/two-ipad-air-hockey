# Rec Room: Bowling in true 3D (style "3D"). Interface contract

The owner, 2026-12-17: "Let's keep what we have as an option to continue to be an option for our
users, but I want to build in a true 3D bowling lane that has a better first-person perspective as
an option. True 3D lane with 3D balls and 3D pins, and have it all look very real in all three
scenes." Asked how real the pins should be and where it runs first, the owner chose **real pin
physics, on one iPad and on two iPads from the start**.

The classic game (`sim.js`, `view.js`, `pin3d.js`) stays the default and must not change in
behaviour. The new one is bowling's style 1, "3D" (CONTRACT-scenes.md section 7).

## 0. What the lead decided

- **Same game, new sim and new view.** The frames, scoring, pinsetter cycle, throw, computer player
  and the two-iPad link stay the ones in `rules.js`, `scorer.js`, `cycle.js`, `throw.js`, `bot.js`,
  `table.js` and `play.js`. The 3D style swaps two parts under them: `sim3d.js` for `sim.js`, and
  `view3d.js` for `view.js`. So `sim3d.js` offers the interface of `sim.js` wherever those files use
  it (same names, same events, the same `getState` / `setState` round trip, the same `PIN` and
  `BALL` constants), and the two-iPad game works the way it does today: both iPads run the same
  sim from the same throw, and the authority's settled state corrects the other.
- **Frame and units.** The lane frame of `bowlingGeometry(cfg, tuning)`, in its px, with x and y
  exactly as the classic sim has them, plus **z up** in the same px (the deck is z = 0). Pin spots,
  the ball's radius and the lane's edges come from that geometry, so a throw aimed at a spot in the
  classic game is aimed at the same spot here.
- **Real rigid bodies.** Ten pins and the ball are rigid bodies with mass, inertia and a
  quaternion. Pins fly, tumble, lean on each other, bounce off the kickbacks and fall into the pit.
  No scripted pin action.
- **Deterministic.** A fixed step. In `step()` only `+ - * /`, `Math.sqrt`, `Math.abs`,
  `Math.min`, `Math.max`, `Math.ceil`, in a fixed order, pins in id order (the rule at the top of
  `sim.js`): no `sin`, `cos`, `atan2`, `pow` or `exp`, no `Math.random`, no time. A quaternion is
  advanced by its derivative and renormalised with `sqrt`.
- **One camera.** A first-person pinhole behind the foul line for the whole picture, fitted by
  pinned picture points like `games/shuffleboard/camera3d.js`. One iPad: the picture is the
  screen. Two iPads: the picture is both screens and the gap, `W` by `2H + G`, one vanishing
  point, the approach on the bowler's iPad and the pins on the other.
- **WebGL2 through `gl/kit.js`** (read only), like `games/shuffleboard/view3d.js` and
  `games/cornhole/view.js`.

## 1. What the view reads from the sim (both packages code to this)

```
sim.pins   array of 10, in id order. Each pin:
           { id, st, x, y, z, qw, qx, qy, qz }
           st            PIN.UP | PIN.DOWN | PIN.GONE (as sim.js; GONE pins are not drawn)
           (x, y, z)     the centre of the pin's base circle, lane px. A pin standing on the
                         deck has z = 0.
           (qw,qx,qy,qz) unit quaternion turning the pin's own frame into the lane frame.
                         The pin's own frame: origin at the base centre, +Z along its axis to
                         the head. A standing, unturned pin is (1, 0, 0, 0).
sim.ball   null, or { st, x, y, z, r, qw, qx, qy, qz }
           st            BALL.LANE | BALL.GUTTER | BALL.PIT (as sim.js)
           (x, y, z)     its centre, lane px; r its radius
           quaternion    its turn, so the finger holes and the swirl roll with it
```

Rotation is `v_lane = q * v_own * conj(q)`, Hamilton product, components in the order
(w, x, y, z). The view uses this formula and nothing else about handedness.

The pin's shape (for the collider and for the mesh) is one table of (height, radius) pairs in
`games/bowling/pinshape.js`, exported as `PIN_PROFILE` in units of the pin's height, with
`PIN_HEIGHT_PER_LANE_W` (a pin is 15 in tall on a lane 41.5 in wide) so both packages size it from
`geo`. The sim package writes that file first; until it exists the view package uses its own copy
of a regulation profile and switches over.

## 2. `sim3d.js` (package S: owns sections 2 and 4)

### 2.1 What the game takes from `sim.js` today, and how `sim3d.js` answers

`rules.js`, `cycle.js`, `throw.js`, `bot.js` and `scorer.js` do not import the sim at all (the bot
is handed `geo`, `tuning` and the standing pins' `{ id, x, y }` by `play.js`). The users are
`table.js`, `play.js`, the classic `view.js` (through the frame model) and the tests.

| Taken from `sim.js` | Who | `sim3d.js` |
| --- | --- | --- |
| `createSim(cfg, tuning)` | table | same signature; the geometry is `bowlingGeometry3d` (2.3): the pins, deck and pit where the classic has them, the foul line, approach, rack and hand `geo.extra` further down a longer lane |
| `DT` (1/120) | table | same value, exported |
| `DROP_S`, `SETTLE_MAX_S` | view, tests | same values and meaning: a pin or ball past the deck's back edge is `off` (pin) or `PIT` (ball) and becomes GONE / is removed `DROP_S` later; the pins are made to rest at the latest `SETTLE_MAX_S` after the ball has gone |
| `PIN { GONE, UP, DOWN }`, `BALL { LANE, GUTTER, PIT }` | play, view | same objects, same numbers |
| `sim.geo` | play, table | the object `bowlingGeometry3d` returns (the fields of `bowlingGeometry`, plus `long`, `k`, `extra`, `classicL`; `L` is the lane's own length), plus `geo.ph3`, the 3D pin's height in px (`pinHeightPx`) |
| `sim.moving` | play, table | same: a ball exists or the pins have not rested |
| `sim.shoot({ x, y, vx, vy, spin, ball })` | table | same rules (speed capped at `maxSpeed * s`, spin clamped to [-1, 1], ignored while a ball exists); returns the ball or null |
| `sim.step()` | table | advances `DT`; returns the reused event array |
| `sim.rack(ids)`, `sim.sweep()`, `sim.clear()`, `sim.standing()` | table, play | same meaning. `sweep` makes every pin that is not UP GONE and stands the UP ones upright, still, where their bases are |
| `sim.setConfig(cfg, tuning)` | table | same |
| `sim.getState()` / `sim.setState(s)` | table (the `state` message), tests | plain numbers only (JSON safe); fields differ from the classic sim's (quaternions, 3D velocities), and the round trip is exact. A state from one style is never given to the other: both iPads play one style |
| `sim.tick` | tests | same |
| `sim.ball`: `x, y, vx, vy, st, t, spin, side, ball` | play (sound, roll level), view | same fields and meaning, plus `z, r, qw, qx, qy, qz` (section 1) |
| `sim.pins[i]`: `id, x, y, st` | play (the bot's standing pins), view | same; `x, y` are the base centre. Plus `z, qw, qx, qy, qz` (section 1) |
| `sim.pins[i]`: `lx, ly, off` (lean, pit clock) | classic view only | `off` same meaning; `lx, ly` the horizontal part of the pin's axis (the classic lean is the same thing); `vx, vy` the speed of its centre of mass; `lvx, lvy, w` are 0 |
| events `hit {pin, speed}`, `clack {a, b, speed}`, `wall {who, id, speed}`, `fall {pin}`, `off {pin}`, `gutter {side}`, `pit {speed}`, `gone`, `rest` | table passes them to play (sounds) | the same names, fields and px/s speed scale. `hit` and `clack` come once per pair and contact, not once per sphere of the collider |
| capsules (`capAx` ...), `tipLean`, wobble springs | nothing outside sim.js | not offered: the 3D pin is a real body |

Nothing outside the sim reads the classic lean or capsule except the classic `view.js`, and the 3D
style uses `view3d.js`. So no reader has to change for the sim; Job 3 only picks the module.

### 2.2 The model (as built)

- Frame: the lane frame of `bowlingGeometry`, z up, deck at z = 0 for y from `deckY0` to the
  foul line and x from `x0` to `x1`. The gutters are concave channels (a circular arc 1.875 in deep
  from `x0` to `gx0` and from `x1` to `gx1`); the kickbacks are walls at `gx0` and `gx1`; past the
  deck's back edge (y < `deckY0`) is the pit, its floor 10 in down and its back cushion at `maskY`.
  One inch is `geo.lw / 41.5` px; gravity is 386 in/s^2 in those px.
- The ball: on the lane it is the classic sim's ball, the same equations and sub-steps (skid, the late
  hook from `spin`, the gutter and the pit), with its friction, hook and gutter drag rescaled for the
  longer run (2.3), so its path is the classic path stretched along the lane. It is heavy and stays on the deck:
  pins push it sideways and back (impulses in x and y), never up. It rolls visibly: its quaternion
  turns with its speed over its radius.
- A pin: a rigid body of revolution (mass 1.53 kg; inertia from the profile in `pinshape.js`),
  with a chain of spheres along its axis fitted to `PIN_PROFILE` and a ring of points on its base
  circle. The ball weighs what its label says (8, 12 or 16 lb).
- Contacts: sequential impulses with restitution and Coulomb friction, a fixed number of
  iterations in a fixed order; penetration is removed by a separate pseudo-velocity pass that
  never changes the real velocities (no energy added). Sub-steps as in the classic sim
  (`MAX_SUB` 24) so nothing moves more than half its smallest sphere in one.
- Sleeping: a pin that has been still for a moment sleeps (no motion, no creep) until an awake
  body touches it moving.
- Standing or down: a pin is UP while its axis is within 45 degrees of upright and its base is on
  the deck; DOWN otherwise (`fall` once when it first goes over). At rest the count is made the
  same way.

### 2.3 The long lane (round two, 2026-12-17)

The owner, after playing on iPads: "I want the lane to be longer, really, everything." The classic lane
is 2.7 lane widths from the foul line to the head pin. `bowlingGeometry3d(cfg, tuning, k)` in
`tuning.js` (with `LANE3D`) puts `k` times that run there: **k = 3.5** (the longest allowed; a
medium flick, 1750 px/s, takes 2.16 s from the foul line to the head pin, a real ball about 2.3).

- Same throw, stretched: a throw is the same throw on a lane `k` times as long that takes `k` times as
  long. `laneTuning3d(tuning, k)` gives the ball friction `/k`, hook pull `/k^2`, the spin's fading `/k`
  and the gutter drag `/k` (the sim and the computer both use it). Then the ball crosses the head pin's
  row at the same place across the lane and at the same speed as on the classic lane, for a throw whose
  sideways speed is `1/k` of the classic one (test: worst 2.7 px across and 0.05 percent in forward speed
  over 60 random throws, hooked or straight). Pinfall is the classic bands without any change to the pins
  or the ball's mass (pocket hits 8.9 pins, about a third strikes; head-on 6.9 with splits; thin 2.8).
- A hooked ball enters the pins at `1/k` of the classic angle (it covers the same sideways distance over
  a longer run). The sweeps show it makes no difference to the pinfall bands.
- A ball in the gutter runs the whole long channel (its drag is `/k` too; tested at 650 and 1500 px/s).
- `SETTLE_MAX_S` counts from the ball's going, so it needs no change.

## 3. `view3d.js`, `camera3d.js` (package V: owns sections 3 and 5)

### 3.1 Interface (written first, so `play.js` can swap it in; as built notes follow in 3.7)

Files: `games/bowling/camera3d.js` (pure maths), `view3d.js` (WebGL2), and `lane3d.js`,
`scene3d.js`, `pinmesh3d.js` beside it (art and meshes, all names end in `3d.js`).

```js
import { createView3d } from './view3d.js';
const v3 = createView3d({ canvas, geo, tuning });   // canvas: the caller's own <canvas>, WebGL2
```

- **Canvas.** The view draws on **its own WebGL canvas, made by the caller** and given to it. Put it
  `position:absolute; inset:0` above the 2D canvas's place and below the HUD, as shuffleboard does,
  and hide (`display:none`) or leave unused the 2D lane canvas for the lane. The view sets the
  canvas's pixel size itself in `resize`. dpr is capped at 2.
- **2D overlays.** The scorer on the masking unit, the foul lamps, the seam target, the hints at
  the rack and the approach are all drawn **in GL by the view**. What stays on the shell's 2D
  canvas, identical to today, is the call panel (strike, spare...): the caller keeps calling
  `v3.drawCallAt(ctx, cx, cy, width, turned, call)` on its own 2D canvas (same signature and
  result as `view.drawCallAt`; the view owns a scorer for it). The caller must clear its 2D canvas
  each frame (`ctx.clearRect`) instead of calling `drawBackdrop`. The DOM board and tickets are
  untouched. `drawBackdrop`, `drawSeamTarget` and `warm` exist as no-ops so a swap needs no branch.
- **Methods** (the same names as the classic view where there is one):
  `setGeo(geo, tuning)` (also when only `tuning.look` changed), `setLook(i)` (0..2, Fifties,
  Seventies, Cosmic; `tuning.look` wins again at the next `setGeo`), `resize(cssW, cssH, dpr)`,
  `draw(frame) -> boolean` (true when it drew: it redraws only when something it shows changed),
  `screenToLane(sx, sy, out, z)`, `laneToScreen(x, y, out, z)`, `drawCallAt(...)`, `info()`,
  `invalidate()`, `dispose()`, and read-only `camera`.
- **`frame`** is the classic model of CONTRACT-bowling 9 / 17.2, unchanged, plus four fields.
  `nowMs`, `ball`, `ballColor`, `hand` ({x, y} or null), `placed` ({x, y} or null), `pins`, `cycle`
  ({kind, t, plan} or null), `ret` ({t, plan, color} or null), `rack` ({colors, out, pick}),
  `canRoll`, `pickHint`, `foulT`, `scorer` (the scorer model), `call` (ignored: it is the shell's).
  Added: `angle` (`lane.angle`, the table's turn), `mode` (`'host' | 'guest' | 'solo'`), `cfg`
  (`table.cfg`, the room `{W, H, G}`), `view` (`{w, h}`, this screen in CSS px; defaults to the
  size given to `resize`), `calibOn` (the seam target). `frame.ball` and `frame.pins` are the 3D
  sim's (section 1). A pin or ball without a quaternion is drawn upright and unturned; a ball with
  no `z` sits on the lane.
- **Touch.** `screenToLane(sx, sy, out, z)` unprojects a screen point (CSS px, this canvas) onto the
  horizontal plane at height `z` (default `v3.handZ`, the height of the centre of a ball carried in
  the hand: the plane the finger moves in), so a ball drawn at (hand.x, hand.y) sits exactly under
  the finger. It is the exact inverse of `laneToScreen(x, y, out, z)`, which takes the same `z`
  (default 0: the lane's surface) and gives CSS px on this screen. `v3.rackZ` is the centre height
  of a ball resting on the rack, `v3.laneZ` is `geo.r` (a ball on the lane). `bindFlickPointer`
  and `createThrow` use `screenToLane` with the default; the rack's slot hit test uses
  `laneToScreen(slot.x, slot.y, out, v3.rackZ)`.
- **Turn.** The camera is fixed to the lane (the bowler's end); the finished picture is turned by
  `frame.angle` in picture px about the room centre, as shuffleboard's is, so two iPads join across
  the seam and the table turns the way the classic one does. Each iPad draws its own half of one
  picture.
- **Size of the lane for the call panel**: `v3.laneScreenW` is the lane's width on this screen at
  the foul line, CSS px (the classic code used `g.lw * lane.scale`).
- Scorer: `v3` creates the real scorer (`scorer.js`) itself; `drawCallAt` uses the same one.

### 3.2 `camera3d.js` (the one camera)

One pinhole behind the foul line, no yaw, the principal point at the middle of the picture, fitted in
closed form from three floor points on the lane's middle line. The same numbers on both iPads from
the same cfg (a pure function of `geo` and `VIEW3D`).

- Picture: two iPads, the room frame `W` by `2H + G` (host's cfg); one iPad, the screen itself.
- Pinned points (fractions of `H`, `H` = half the picture): the approach's near edge (`nearF`), the
  foul line (`foulF`), the head pin's base (`headF`). Duo: `v = H + G + f * H` for the first two and
  `v = headF * H` for the head pin. The lane's width at the foul line is `foulW` of the picture width,
  and `shift` moves the eye right by that many lane widths so the ball rack stays on the picture.
- Tuned numbers (`VIEW3D`): duo `{nearF .85, foulF .4, headF .8, foulW .55, shift .15}`, solo
  `{nearF 1, foulF .4, headF .6, foulW .55, shift .15}`. They came from a numeric search over the
  sizes and gaps 0, 40 and 83 px (about 0 to 60 mm): pitch about 37 to 38 degrees (solo about 24), the head pin about
  10 percent of `H` tall. The lane runs straight across the seam for any gap: a gap only moves the
  pins up the picture. For a gap above about 150 px the pitch rises (it is 48 at 300 px) and stays valid.
- `screenToLane` is the exact inverse of `laneToScreen` at the same height (test: worst error under
  1e-5 px at heights 0, `r`, `handZ`, `rackZ`).
- Exports: `VIEW3D`, `worldSizes`, `pictureOf`, `makeCamera3d`, `project`, `pictureToLane`,
  `pictureMatrix3d`, `screenMatrix`, `mul4`.

### 3.3 The scenes

One `SCENE[look]` table in `scene3d.js` sets the lamps, the exposure, the oil, the blacklight and
the pin glow. The key lamp hangs over the far end and a little beyond it (soft shadows fall toward
the bowler); a fill from the bowler's side keeps the pins white; the lane mirrors the far wall's
painting, the ceiling lamp bars, the pins and the balls (glossy front, dry back end).

- Fifties: cream and turquoise masking unit, chrome, white pins with red neck stripes.
- Seventies: dark wood wall with orange, gold and avocado stripes and rings.
- Cosmic: blacklight. Neon lines on a near-black wall, glowing arrows, dots and foul line, pins and
  balls that glow, running lights along both gutters (22 lamps a side, chasing every 1.3 s).

### 3.4 What is drawn

Everything the classic view shows: maple and pine boards (baked on the GPU, 1024 by 4096) with splice,
dots, arrows and foul line; the approach with dots; gutters as real circular channels; kickbacks; the
pit, cushion and masking unit; the ball return and its rack; the sweep bar and the pin table moving
as `cycle.js` says; ten lathe pins and spheres with finger holes, a marbled resin and the weight
printed on them; the scorer drawn by the real `scorer.js` into a texture on a screen in the masking
unit; foul lamps, the pick ring, the placed-ball chevrons, the seam target. Redraw only on change
(a signature of the frame, plus about 30 a second where something idles).

### 3.5 Cost

Two draw passes of the pins and balls plus one for the shadow map, 2048 square. No allocation per
frame in `draw` except the seam target (only while `calibOn`). The build (programs, baking, meshes)
takes about 0.3 s once per look.

### 3.6 Files

`camera3d.js` (camera), `scene3d.js` (all GLSL and `SCENE`), `lane3d.js` (static meshes and 2D
paintings), `pinmesh3d.js` (pin lathe, sphere, poses), `view3d.js` (`createView3d`).

### 3.7 Known limits

- The lane is the classic lane squeezed about 6.4 times lengthwise (the sim's frame), so even the
  first-person view looks down on it at 24 degrees (one iPad) or 38 (two). A real lane would need
  a much longer picture.
- The head pin is about 10 percent of `H` tall; the ball rack pushes the eye to the right, so the
  lane sits a little left of the middle.
- With a gap over about 150 px the camera stays valid but tilts more steeply.
- The scoreboard is a screen painted by `scorer.js` on the masking unit; it is small on a phone.
- Reflections are a mirrored second draw of the pins and balls masked to the lane, not a screen-space
  reflection: nothing else (the kickbacks, the bar) is mirrored.

### 3.8 As built, round two (2026-12-17): the classic look on the long lane

The owner played the first 3D lane on real iPads and asked for the classic's look, a longer lane, a
scoreboard that is never cut off, and more depth. Sections 3.2 to 3.7 describe round one; where they
disagree, this section is the truth.

- **The geometry is `bowlingGeometry3d(cfg, tuning)`** (k from `LANE3D.k`, now 3.5). The view reads
  every position from it and hard-codes none. `pictureOf` uses `2H + G` for the room frame (on the long
  lane `geo.L` is the lane's own length, not the picture).
- **The camera** is fitted from the taper (the lane's width at the head pin over its width at the
  foul line), the foul line's row and width, and the head pin's row; `shift` moves the eye right by
  that many lane widths (the rack stays on the picture) and a lens shift (`cam.cx`, the principal
  point off the middle; `pictureMatrix3d` adds it) puts the head pin back in the middle. `VIEW3D`:
  duo `{taper .63, foulW .6, foulF .48, headF .47, shift .6, centre 1}` (`foulF` a fraction of `H`
  down the bowler's iPad, `headF` down the far iPad), solo `{taper .6, foulW .52, foulF .8, headF .35,
  shift .5, centre 1}` (fractions of the screen). At k 3.5: pitch about 18 to 19 degrees on two iPads,
  about 9 on one; head pin 8.7 percent of `H` (744 by 1133), 9.2 (820 by 1180), 10.0 (1024 by 1366)
  on two iPads, 7.3 to 7.8 percent on one. Pins taller than this need a squatter lane: the rack at the
  lane's right and the pins' size bound the taper to about 0.6 (the classic itself uses 0.62).
- **The floor is the classic painting.** `paintFloor` (lane3d.js) makes a classic `createView` with
  the long geometry and no perspective (`perspTaper 1, deckDepth 1, nearLean 0`) and draws an empty
  model a band at a time straight into one GL texture: the boards and joints, arrows, dots, pin spots,
  foul line, gutters' paint, capping, the ball return's cover and rack, the neighbours' lanes, the
  gloss. One lane's tile (`floorTile`, from the capping's left edge to the middle of the track cover),
  mirrored across the hall by the sampler as the classic far screen does. Rows: about 0.75 a px over
  the far part, 1.6 a px over the last 2.2 lane widths and the approach (`floorMap`, at most 8192 rows;
  about 1300 by 5200 texels at 820 by 1180). The cosmic gutters' chasing lights are left out of the
  painting (the 3D view runs them live). The room's shader divides by the light a level floor gets
  (`uRef`) and uses a flat tone curve (`toneFlat`), so the painting shows as painted, then adds the 3D
  light: shadows, contact shadows, oil and its sheen, a soft mirror of the wall.
- **Real 3D parts on top of the painting:** the gutters of every lane as curved channels (seen down
  into), raised capping with its edge, the kickbacks, a dark deep pit with the cushion, the ball
  return's hood, rack housing and rails, the floor running on under the bowler (to `L + 30 lane widths`).
- **The wall** is the classic `wallUnit` (exported from view.js) over every lane of the hall, the
  neighbours dimmed as on the classic far screen, the dark of the pinsetters under the units.
- **The scoreboard** is a screen hung square to the bowler's eye and fitted in the picture, not on the
  wall: across the top of the far screen (two iPads: rows 0.016 to 0.181 of `H`; one iPad: 0.012 to
  0.142 of the screen), 2.2 percent of the width in from each side. Its frame is painted in the look's
  style (cream enamel, teal lip and lamps; a wooden bezel with orange and gold and brass screws;
  black with neon borders and dots), once per layout; the real `scorer.js` draws into its opening in
  the classic far screen's units (width `W`). Names, every frame and the totals fit at 744, 820 and
  1024 wide, on one iPad and on two (checked by eye in the pictures listed in 5.4).
- **Balls** wear the classic `bakeBallTex` surface (exported), six to a texture. **Pins** add a shadow
  side in the look's pin shade, a darker neck, the lacquer's long highlight down the belly, a rim of
  light from the units, besides round one's key and fill, contact and cast shadows and lacquer.
- **Free room for the DOM score panel** (fractions of each screen, the screen as its owner holds it):
  the bowler's iPad (two iPads): a full-width band from 0.80 to 1.00 of `H` (the ball's hold stops at
  0.71 plus its radius; the rack ends at 0.79). The watcher's iPad: the 3D scoreboard fills 0.016 to
  0.181 across the width; below it the masking units, the pins (to 0.47) and the lane; only the
  neighbour's lane, x 0.88 to 1.00 from 0.35 down, is free (a narrow strip). One iPad: the 3D
  scoreboard fills 0.012 to 0.142 across the width; below the approach, x 0 to 0.70 from 0.91 to 1.00
  (the rack takes x 0.71 to 0.95 down to 0.95).
- **Known limits now:** the build paints the floor once per look and size (about 0.3 s on a Mac; more
  on an iPad, not measured). The far part of the lane is at 0.75 rows a px, so its boards soften with
  distance (as they would). Cosmic pins are lighter than the classic's violet. The mirror is still a
  second draw of pins and balls. `woodParams` and `WOOD_FS` are no longer used by the view.

## 4. Joining them: `play.js`, `table.js`, `bot.js` (package S, after sections 2 and 3)

As built, 2026-12-17. Style 0 is the game as it was: the same sim, view, bot aim and messages
(plus a `style: 0` field in `cfg` and `state`, which an older guest ignores).

- `table.js`: `o.style` (1 the 3D lane, else 0) picks `createSim` from `sim.js` or `sim3d.js`.
  `table.sim` is now a getter, a new object when the style changes; `table.style` reads it.
  `cfg` and `state` carry `style`. `table.setStyle(s)`: the authority makes a new sim at once
  (era + 1), sends `cfg` and starts a fresh game (`again`, which sends `state`); a guest sends
  `{ t: 'style', style }`, which the host's table raises as the event `style` for the runner. A
  guest whose `cfg` or `state` names the other style makes the new sim before it takes the state.
- `play.js`: `styles` (`Classic`, `3D`), `styleLabel` `Lane`, `style`, `setStyle(i)`, `view3d`
  (the 3D view or null), and `sim` is a getter. `setStyle` returns `View: First person. A new game starts.`
  (or Overhead), `View: First person.` when it is already in use, `The other iPad is asked to change the view.`
  on a guest, and `First person cannot run on this iPad.` where it cannot. A guest's ask reaches the
  host's runner, which changes the lane and shows the same line through `o.onNotice`.
- The 3D view: its own WebGL2 canvas, `position:fixed` at the top left, inserted before the
  shell's 2D canvas so it is drawn under it, `pointer-events:none`. The 2D canvas is cleared each
  frame and keeps the strike and spare calls (`drawCallAt`) and every touch. Made when the style
  is 1 and dropped (its context let go) when the style goes back or the game is closed.
- Where things are on the screen goes through one adapter (`scr` in `play.js`): the classic
  lane's transform, or `view3d.screenToLane` / `laneToScreen`. The flick takes the touch at the
  hand's height; a touch on the rack is taken again at `rackZ`; `nearScale` is the classic lane's
  only. The hint, the totals and the call panel's width use `laneScreenW`.
- The flick (round two): `fingerFactors()` in `play.js` measures the camera at the foul line, at the
  hand's height: `jx`, `jy` are the lane px a CSS px of finger covers across and along the lane. The
  forward gain is `1 / (lane.scale * jy)` (the same ball speed for the same finger speed on the glass as
  the classic lane; the first round's width-only guess was off by 2.2 on one iPad), and `flickSide`
  (`flick.js` multiplies the sideways part by it) is `(jy / jx) / k`, so a turn of the finger lands the
  ball at the same place across the lane at the pins as on the classic lane though the run is `k` times
  longer. `LANE3D.aimDamp` 0 turns the `1/k` off (the ball then goes where the picture's perspective
  says, and a given finger error misses by `k` times as much). The hook is read by `throw.js` from the
  finger as it is on the glass (`spinSide = jy / jx`), not from the damped shot. Where a ball may be
  carried and set down (`holdMaxY`, `homeY`, `foulY`, the rack slots) comes from the long geometry.
- The ball's trip home (`cycle.js` `returnPlan`) is as long in seconds as on the classic lane on purpose
  (the track under the long lane is longer, so the ball is quicker on it).
- No WebGL2 (a probe at start) or a view that will not build: the host or the only iPad plays the
  overhead view and says `First person cannot run on this iPad. This is the overhead view.`; a guest
  asks the host for the overhead view at once (again every step until the link takes it) and, until the
  host answers, shows only the line `First person cannot run on this iPad.` on a dark screen and takes no
  throw: the classic view cannot draw the long lane, so there is no picture to be wrong.
- `bot.js`: `chooseShot({ ..., lane: '3d' })` uses `LEVEL_3D`, the same levels with the aim
  retuned for real pins on the long lane (easy `aim` 0.16, medium 0.051, hard `aimFirst` 0.037), and
  the long lane's friction and hook (`laneTuning3d`) in its allowance for a hook. Averages are in the
  bot test (classic bands 85-115, 135-165, 185-215). The classic levels are unchanged.
- Tests: `tools/recroom-bowling3d-sim-test.mjs` (the physics), `tools/recroom-bowling3d-bot-test.mjs`
  (the computer's levels on the 3D lane), `tools/recroom-bowling3d-link-test.mjs` (one iPad and
  two on the 3D lane, the guest in step after every ball, a change of lane from either iPad).

## 5. Dev pages and what was checked

### 5.1 Dev page

`/recroom/dev/bowling3d.html` (no sim needed). Parameters: `demo=rack|hand|roll|strike|down|sweep|return|foul`,
`look=0|1|2`, `mode=solo|host|guest`, `duo=1` (both iPads in one window, the guest turned), `w`, `h`,
`gap`, `dpr`, `t=<ms>` (freeze the clock; for `sweep` and `return` it is the time into the cycle),
`mag=<n>&at=<x>,<y>` (a CSS close-up about a lane point), `calib=1` (seam target), `color=0..5`,
`angle`, `scale`, `ui=0`, `quiet=1`, and `cam_<key>=<n>` to override a `VIEW3D` number
(`cam_foulW=0.6`, `cam_shift=0.2`, ...). `strike` is a frozen moment with ten hand-written pin poses in
the air. `sim=1`: the real `sim3d.js` drives the view; buttons throw down the middle and into the pocket, and rack again.

### 5.2 Tests

`node tools/recroom-bowling3d-cam-test.mjs` (round trips, pins at their fractions, the seam, sizes and
gaps), `node tools/recroom-bowling3d-view-test.mjs` (meshes, lathe, poses, palettes, shader uniforms,
house rules).

### 5.3 What was looked at

Every demo in all three looks in a browser tab (no console errors): rack, hand, roll, strike, down,
sweep at three moments, return, foul with the seam target, and the two-iPad pair at gap 83.

### 5.4 As built, round two

- `?sim=1` builds its geometry with `bowlingGeometry3d` like every other mode; `k=<n>` overrides
  `LANE3D.k` for the dev page. The `cam_<key>` overrides now take `taper`, `foulW`, `foulF`, `headF`,
  `shift`, `centre`.
- `recroom-bowling3d-cam-test.mjs` now runs on the long geometry at k 2.5 and 3.5, on 744, 820, 768
  and 1024 wide iPads with gaps 0, 40, 83 (and 150, 300 for the round trips): the pinned rows, the
  head pin in the middle and at least 8.5 percent of `H` (duo) or 7 percent (solo, portrait iPads),
  the back pins below 0.27 `H`, the rack and the hand on the bowler's iPad, straight lane edges
  through the seam, exact round trips, host and guest identical.
- `recroom-bowling3d-view-test.mjs` adds the floor's map (fits 8192 and Safari's canvas area, rows
  run down the lane, more rows near the bowler, our lane among the hall's, no overlaps).
- Pictures compared side by side with the classic `dev/bowling-art.html` (`scene=full`), every look,
  on one iPad, on the two-iPad pair and on the watcher's iPad turned: rack, hand, roll, strike,
  sweep, foul.


### 5.5 Round two, the fit (B3, 2026-12-17; follow-ups the same day)

The owner played on two real iPads: the lane looked too short and the scoreboard cut off "You" and
"Them". The camera and the approach were refitted. S2's physics and V2's art stay.

- Camera (`VIEW3D`): two iPads taper 0.47 (was about 0.6), `foulW` 0.6, `foulF` 0.51, `headF` 0.42,
  `shift` 0.08. One iPad taper 0.42, `foulW` 0.52, `foulF` 0.69, `headF` 0.27, `shift` 0.02. The lane's
  middle line leans under 1 degree from upright on the glass (limit 2.5). Head pin: 6.6, 7.0 and 7.6
  percent of the far iPad's height at 744, 820 and 1024 wide (two iPads); 5.2 to 5.5 percent on one iPad.
  The one iPad's lane is a little shorter on the glass than before (`foulF` 0.74 to 0.69): that is the
  price of the whole rack fitting on the approach.
- One iPad is told apart by `isOneIpad(cfg)` in `tuning.js`: `G` is 0 and the shape is the 820 by 1180
  shape. The geometry only gets `{ W, H, G }`, so the shape is all it has. A pair on an exact 820x1180
  table with a gap of 0 would read as one iPad: harmless, it just takes the one iPad's rack numbers.
  The sim, the pick-up code and the view all read the numbers from `bowlingGeometry3d`.
- Geometry (`LANE3D`, `LANE3D.solo` and `bowlingGeometry3d`, 3D only, the classic geometry is untouched):
  `approach` 2.6 lane widths, `home` 1.6 (one iPad 1.8: foul line to where a ball in the hand starts),
  `calib` 0.8 (one iPad 0.7: where the flick gain is measured, as a fraction of foul line to home),
  `rackIn` 0.15 (0.2), `rackTop` 3.4 (3.2: the far slot's centre, in ball radii below the foul line),
  `rackMouth` 1.0 (0.9: the hood's reference above the far slot), `rackStep` 2.1 (2.3) ball radii for the
  first gap and `rackGrow` 1.0 (1.12) for each further one. The whole rack, its hood and its housing
  stand on the approach: the hood's far end is 0.3 (one iPad 0.2) ball radii behind the foul line, and
  nothing is over the gutter or the lane. The cam test checks it at all three sizes.
  Rack balls are touch targets of at least 44 by 44 CSS px that do not overlap; `slotAt` in `play.js`
  uses 0.49 of the gap to the nearest neighbour as its reach in the 3D view (the classic keeps 1.15
  radii).
- Room to throw at 820x1180: foul line to the bottom edge 578 px (two iPads) and 366 px (one iPad);
  ball home to foul line 466 and 199 px. The cam test pins these, scaled with H, at all three sizes.
- The totals panel (`updateBoard` in `play.js`, CSS inline there): on the bowler's iPad and the one
  iPad it sits bottom left, on the watcher's iPad (and the turned pass-and-play screen) top left (top
  right when turned), always upright for its screen, 76 to 104 px wide, off the lane. The help line
  moved to the approach, 45 percent of the way from the foul line to home (3D only). The strike and
  spare call rides at 0.28 of the screen on a pair's bowler iPad (0.34 on one iPad, 0.36 in the classic)
  so it clears the rack's hood.
- The scoreboard on one iPad keeps 64 CSS px free on each side (`MENU_CLEAR` in `view3d.js`: the menu
  button is 8 px in and 48 px square, so the board is 8 px clear of it) and is centred. On two iPads the
  board is on the other iPad's turned screen, so it is never beside the button.
- The flick: S2's rule is unchanged (`LANE3D.aimDamp` 1, `fingerFactors`). Its gain is measured at
  `calib` instead of at the foul line, because real flicks release well below it. At the same finger
  speed the ball goes 0.97 to 1.01 of the classic's speed on one iPad and two. Nothing was run on a
  real iPad.
- Small things: the Cosmic pins take the classic's violet; `woodParams` and `WOOD_FS` were removed.
