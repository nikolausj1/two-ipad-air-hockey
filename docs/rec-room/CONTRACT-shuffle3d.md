# Shuffleboard, first-person 3D view (worker package)

Files: `games/shuffleboard/camera3d.js` (pure maths), `games/shuffleboard/view3d.js` (WebGL2), `dev/shuffle3d.html` + `.js`,
`tools/recroom-shuffle3d-test.mjs`. `view.js` only gained `export` on `bakeTable`, `pkCap`, `pkVeins`, `pkInlay`, `RAIL_FRAC`, and an optional third argument `opts` to `bakeTable`.

## 1. The camera

World: lane frame with a height. x across, y along (y = L at the shooter), z up from the board top (z = 0). Gutter felt is at
`-gutterD`, rails top at `+railH` (`worldSizes(geo)`).
Picture: the room frame, W by L px, shooter at the bottom, exactly as cornhole's. A pinhole camera, principal point (W/2, L/2), eye
at x = W/2, looking down the table. `makeCamera3d(geo, lift)` returns `{ W, L, F, cx, cy, pitch, ex, ey, ez, f, u, lift }` (same
shape as cornhole's camera, so `pictureMatrix` and `screenMatrix` from `cornhole/camera.js` work on it).
The fit is closed form from four pins (`VIEW3D`); pitch, F and the eye come out of it (820 x 1180: pitch 65 degrees, the eye
over the table in front of the near end).

`VIEW3D`: `nearV` .94 (board near end, fraction of L from the top), `foulV` .90 (far foul line, fraction of H: on the far iPad),
`taper` .5 (far end width / near end width), `nearWidth` .86 (board near end / W), `overheadF` 1.5, `liftRamp` .2, `dprCap` 2.

Why not pin the far end of the board: a 3 : 1 table seen with a 0.5 taper cannot also fill the picture's length (the table
would need pitch above 90 degrees). So the far end falls out of the fit at about v = .24 L; the zones 3 and 2 are about 85 px
tall each on 820 x 1180 and the 1 zone about 320 px. Raise `taper` or lower `foulV` to enlarge the 3 and 2.

`lift` 0 first person .. 1 overhead (pitch 90, eye at (W/2, L/2, F)). At 1, `project(cam, x, y, 0)` is exactly (x, y).
`liftOf(angle)`: 0 at angle 0 and pi (exact), a smooth bump over each half turn, 1 in the middle, symmetric, from the angle alone.

API: `project(cam, x, y, z, out)` -> `{u, v, d}`; `pictureToLane(cam, u, v, out, z = 0)` -> `{x, y, ok}`;
`alongRay(cam, x, y, z0, z1, out)`; `pictureMatrix3d(cam, out)`.

## 2. The view

`createView3d({ canvas, geo, tuning })` -> `setGeo(geo, tuning)`, `resize(cssW, cssH, dpr)` (dpr capped at 2), `draw(frame)` ->
boolean (true when it drew), `screenToLane(sx, sy, out)`, `laneToScreen(x, y, out, z = 0)`, `setPose(angle, mode, w, h)`,
`setLift(l|null)` (dev), `invalidate()`, `info()`, `camera`, `dispose()`.

`frame` = what main.js gives the 2D `view.draw` (`pucks, hand, turn, phase, nowMs, upright, upright2, summary, ghosts`; pucks carry `a`) plus
`angle` (lane.angle), `mode` ('host'|'guest'|'solo'), `cfg` ({W,H,G}), `view` ({w,h}, this screen in CSS px), `calibOn`.
Dev only: `liftOverride`.

The frame is the 2D lane: the view owns a `createLane` and sets its angle, role and size each draw. The camera is fixed to the
table; the finished picture is turned by `lane.angle` in picture px about the room centre (the screen matrix is
`screenMatrix(lane) * pictureMatrix(cam)`), so a non-square screen is never squashed and host and guest join across the seam
and the gap exactly as in 2D. Letterboxed solo screens show the room continuing beyond the picture.

`screenToLane` unprojects to the plane of a resting puck's top (z = `touchZ`), so the held puck, drawn on the board at that point,
has its top exactly under the finger.

## 3. What the lead does in main.js

1. Create a second canvas, `position:absolute; inset:0` like the 2D one, in the DOM **above the 2D canvas, below the HUD**
   (z between 0 and 4). Create it only when 3D is on; hide the 2D canvas (`display:none`) and skip its `draw()`.
2. `view3d = createView3d({ canvas: c3, geo: table.sim.geo, tuning: table.tuning })`; on resize `view3d.resize(cw, ch, dpr)`;
   on `build()` `view3d.setGeo(...)` (rebuilds the baked table, about the cost of the 2D bake).
3. Every frame call `view3d.draw({ ...the 2D frame, angle: lane.angle, mode: session.mode (or 'solo'), cfg: table.cfg,
   view: { w: cw, h: ch }, calibOn: table.calibOn })`. Do not call `drawBackdrop` or `drawSeamTarget`: the view draws both itself.
4. Pointer: `bindFlickPointer(c3, view3d, flick)` (the view has `screenToLane`). Keep the 2D `lane` for the sim, `startSpin` and
   `tickSpin`; its `screenToLane` is no longer used for input. HUD pins use `view3d.laneToScreen`.
5. On leaving 3D call `view3d.dispose()` and drop the canvas.
6. Cap: if frames drop on an iPad, `VIEW3D.dprCap = 1.5`.

## 4. Look

Sizes (`worldSizes`): the puck is `0.64 r` tall (`puckH`), the felt lies `1.05 r` below the board (`gutterD`: the board is a thick slab in
a deep cradle), the resin dome rises `0.09 r`. `touchZ` is `puckH` (the finger's plane is the top of a puck lying on the board) and
`liftZ` is 0: nobody lifts a shuffleboard puck, so a held puck is drawn on the board at (hand.x, hand.y) and its top is exactly under
the finger. `alongRay` stays in `camera3d.js` but the view no longer uses it.

Table: floor, rails with real height and a 45 degree chamfer on the inner and outer top edges, felt sunk below the board with walls, the
2D bake as the colour of board, felt and rails (`bakeTable(g, want, { flat: true })`: the same table without its painted lamp glows; the
2D view calls it without the option and is unchanged). The board's side wall carries the strips down, darker toward the foot, with a bright
finish line at the top edge; the rail's inner wall takes the rail's painted wood and darkens toward the felt. The board gets a faint
value-noise grain along y and a matching wobble in the gloss.

Light: two lamp bars hang at `lampH` over y = -0.04 L and 0.62 L (`LAMP_Y`), from x = 0.2 W to 0.8 W (never in frame). Both are farther
down the table than most resting pucks, so a puck's shadow falls toward the shooter, where it is seen, and the bars' images in the
lacquer (near y = 0.26 L and 0.68 L) lie clear of the numerals and the foul lines. Every lit surface gets its
direct light from six points (three per bar) with analytic soft shadows of the pucks: each puck is an upright cylinder tested against
the ray to the lamp point (distance from its axis to the ray's passage through its height band; the penumbra grows with the height of
the passage, `uSoft`), plus ambient occlusion from the pucks. The room's dim fill (`AMB`) is small beside the lamps (`DW`) and half of
it dims with the lamps' own shadow, so shadows read on the board. Up to 12 pucks cast (gutter pucks are dropped first); the shaders get them
as uniforms (`uPk`, `uPkH`, `uSelf`). No shadow map, no extra target. Reflections: the lacquer, the brass and the resin reflect the two
bars (`room()`), the brass wall also reflects the wood and felt round it (`below()`), a puck standing in a lamp's reflection blocks it.
On the board a bar's image is a thin bright line (`uBarT` = 0.012 W, a tight blur, wavering a little with the grain) inside a broad
faint halo. Mirrored pucks in the lacquer are the real point shaded from the mirrored eye, weighted by the board's Fresnel and masked to
the board; only the foot shows, gone within 0.6 of the puck's height (a sharp image of the whole puck read as a ghost). ACES tone map.

Puck: a lathe of a machined brass weight (bottom chamfer, one groove, rounded top shoulder, flat lip, recess) and a resin cap in the
recess, domed, mapped in the puck's own frame so its texture turns with the puck. The puck turns by `p.a` (the sim's angle; if a puck has
none, a per-id angle), the waiting or held one by `frame.handSpin` (default 0.6).

States: the waiting puck is solid and still with a warm halo on the board that breathes (about 30 redraws a second); ghosts lift straight
up by 1.5 r and fade; a falling puck is a closed form of the sim's shared state (`x`, `y`, `fallS`): it pivots on the board's corner as its
centre crosses the edge (tilt up to 0.55 rad), drops once it is clear of the wall, lands, rocks twice and lies flat, at 1.02 r from the
edge, never past the rail. Flat tags and rings on counted pucks, the seam target as a 2D overlay texture.

Fallen pucks stay: while a puck is falling its latest rest pose is remembered by id; when the sim deletes it the view goes on drawing it
lying on the felt, and it still shades its neighbours. A puck that would overlap an earlier one in the same gutter stops short of it along
the gutter. "Earlier" is by the sim tick the fall began at (`frame.tick` less the ticks it has been falling, then by id), so both
iPads agree even when they first see two falls on different frames; without `frame.tick` it is the order the view first saw them. The memory is cleared when `frame.round` changes, when `frame.shots` goes down, on `setGeo`, and when a remembered id shows up
again in `frame.pucks` in a state other than falling. Where the gutter is narrower than a puck (the near end) there is no memory and the
puck fades out after `FALL_S` as before.

Optional `frame` fields: `handSpin` (angle of the waiting or held puck), `round`, `shots` and `tick` (the sim's tick; for the memory
above), and `ghosts[].a`.
Redraws only on a changed signature (the summary rings animate at 60 a second, the waiting puck's halo at about 30).

## 5. Dev page

`dev/shuffle3d.html`, URL parameters as listed at the top of `shuffle3d.js`. For a close-up of real pixels:
`?demo=zones&dpr=2&ui=0&mag=3&at=410,300` scales the canvas by `mag` about the lane point `at` and puts that point mid window. The
solo frame is `H / 2` tall by default; use `&h=2360` for the full 820 px wide, 1180 px per iPad table (puck radius 45). Demos: `zones`,
`fall`, `gutter` (pucks lying in the gutters and one held mid fall, `&fix=<s>` pins the fall time), `pack` (five close together), `sum`.

## 6. Known limits

The dim fill is a flat constant (no real interreflection). Tilted pucks cast and receive shadows as upright cylinders. Pucks drawn in the
gutter are not mirrored in the lacquer.

## 7. As built: the long table (tuning view3d 2), 2026-12-17

Three views now: 0 Overhead, 1 First person, 2 Long table (`VIEWS` in tuning.js). Views 0 and 1 are as they
were, to the last bit: geometry, camera, sim and the computer player are checked against values captured
before this work (tools/recroom-shuffle-long-test.mjs, section 1), and dev frames of view 1 hashed the same.

**The board.** On the long table the board is `LONG.k` = 2.5 times as long, as wide, same puck. The world
(lane) length `geo.L` and the picture length `geo.PL` (2H + G) are no longer the same; `pictureLength(geo)`
in camera3d.js gives the picture's. The 3 and 2 zones keep their share of the board (k times as deep, about
5.9 puck widths), so the game is no easier. The foul lines are placed in the picture through the camera's
map along the centre line, `v = A + B / (D + l)` (rational, `longMap` in tuning.js): the far one at
`LONG.foulV` (0.9) of H on the far iPad, the near one `LONG.nearFoul * nearFoulFrac` of H past the seam
(0.25 H by default, about where view 1 has it). No line falls in the gap or within 24 px of a seam edge
for gaps 0 to 60 mm (tested on five screen sizes).

**The camera** (`fitLong`): far end pinned at 0.12 H (round two of 2026-12-17: it was 0.09 and the rail met the score bar), near end at 0.95 of the picture, near end 0.88 W wide,
far end half that. The eye sits behind the near end. At 820 by 1180:

| k | board, puck widths | pitch, degrees | eye height | eye behind near end | waiting puck seen from, degrees |
| --- | --- | --- | --- | --- | --- |
| 1.6 | 39 | 52.1 | 51 r | 14 r | 72.8 |
| 2.0 | 49 | 39.1 | 64 r | 46 r | 52.8 |
| **2.5** | 62 | 30.3 | 72 r | 81 r | **40.3** |
| 3.0 | 74 | 24.9 | 75 r | 113 r | 32.9 |
| 3.5 | 86 | 21.1 | 77 r | 143 r | 27.9 |

So 30 to 42 degrees needs k of about 2.5 to 3.3 with these pins, not 1.6 to 2.0. k = 2.5 gives 40.3 to 40.5
degrees on every screen and gap tested. The eye is still high (like standing on a step behind a long table).

**Physics** (`playTuning`, one place): positions along the table times k, time times `LONG.b` = 1.3, so
speeds times k / b, friction times k / b^2, drag divided by b. Sim, flick and computer player all go through
it; the sliders keep their meaning. The flick also has `flickY` 0.57 (along) and `flickX` 1.1 (across,
through `flickSide`), so the same finger movement on screen sends the puck the same share of the table and
the same place across it as in view 1 (tested within 2 points and 3 px). The computer player's direction
error is divided by k on the long table so it aims as well as on the short one (tested).

**Changing length mid-game** (long to or from either other view): the round starts again on both iPads,
pucks cleared, scores, round and who shoots first kept, and both show "The table changed length, so this
round starts again." (table event `notice` with `length: true`). Overhead to First person stays seamless.

**Look.** Lamps re-placed for the long table (`LAMP_Y_LONG`, `LAMP_R_LONG`) so their glints land in the 1
zone and between seam and near foul line, clear of the lines. The table is baked anisotropically (more
pixels along), long side at most 4096. The turn lifts to an overhead camera that shows the whole long table,
the look-at point sliding to the middle; same timing on both iPads.

**HUD** (all views, two iPads): the score bar sits on each iPad's outer edge (the bottom of each screen), slim; the round summary sits by
the seam edge. One iPad unchanged. (The menu button is back in the upper right: section 8.)

**Defaults**: friction 1000, drag 1.2. A saved tuning with exactly the old defaults (900 and 1.8) takes the
new ones on load (`migrateTuning`).

**Known limits.** A guest without WebGL2 on a host's long table draws the 2D view of a table that is the
wrong shape (host falls back to Overhead only when it is the one that fails).

## 8. As built: round two of 2026-12-17 (the owner played on real iPads)

**Two views.** The set-up row and the in-game menu row read `Overhead | First person`. First person is the long
table (section 7). The short first-person table is no longer a choice. Storage and the wire keep the numbers:
`view3d` 0 is Overhead and 2 is the long table. A stored or received 1 becomes 2: `migrateTuning` (a saved
tuning), `table.js` (`viewOf` for a guest's ask, and the tuning of `createTable` and `applyCfg`, so a `cfg`
carrying a 1 is read as 2). The row's choices are 0 and 1; `viewOfChoice` and `choiceOfView` (tuning.js) turn
them into `view3d` and back, and `VIEWS` has two names. In the lobby, `settings.looks.shuffleboard` 2 (the long
table's choice last round) is read as 1, and a saved `view3d` 2 or 1 shows as First person. The short view's
code (`geo.long` false with `view3d` 1 in tuning.js, camera3d.js and view3d.js) stays, unreachable from the game;
the dev page can still draw it with `view=1`. `tools/recroom-shuffle-long-test.mjs` guards both the old numbers
of the short view (geometry, camera, sim) and the new mapping.

**The far end.** `LONG.farV` 0.09 to 0.12 (`k` stays 2.5). Measured by projecting the table's far rail, the
outermost edge, against the score bar (52 CSS px tall, `hud.css`, at the bottom of the far iPad, which is the top
of the picture): floor between the bar and the far rail top, at 820 x 1180 41.6 px, 744 x 1133 39.4 px,
1024 x 1366 53.7 px (at least 24 wanted). The board's far edge itself sits at 141.6, 136.0 and 163.9 px from the
picture's top. The near end is unchanged (the near end of the board is at the same picture row to 0.1 px). One
iPad: the picture is the screen at half scale, so the far rail is 47 px from the top and the bar is not there.

**The menu button** is in the upper right corner of each iPad again, in both views and on one iPad or two
(style.css `#btn-menu`; the `body.rr-hud-outer` rule and class are gone). The bar and the messages stay at the
bottom edge of each iPad; its right padding is the ordinary 12 px. The round summary line has 72 px of side padding
so it never runs under the button. At 820 x 1180 the button (48 px, 8 px in) lies over the table's rail wall and
the floor beside it, not the playing surface: the rail's inner edge is 18 to 63 px clear of it at all three sizes
(measured on the long table, both halves).
