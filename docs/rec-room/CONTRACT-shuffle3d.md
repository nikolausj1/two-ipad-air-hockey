# Shuffleboard, first-person 3D view (worker package)

Files: `games/shuffleboard/camera3d.js` (pure maths), `games/shuffleboard/view3d.js` (WebGL2), `dev/shuffle3d.html` + `.js`,
`tools/recroom-shuffle3d-test.mjs`. `view.js` only gained `export` on `bakeTable`, `pkCap`, `pkVeins`, `pkInlay`, `RAIL_FRAC`.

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

`frame` = what main.js gives the 2D `view.draw` (`pucks, hand, turn, phase, nowMs, upright, upright2, summary, ghosts`) plus
`angle` (lane.angle), `mode` ('host'|'guest'|'solo'), `cfg` ({W,H,G}), `view` ({w,h}, this screen in CSS px), `calibOn`.
Dev only: `liftOverride`.

The frame is the 2D lane: the view owns a `createLane` and sets its angle, role and size each draw. The camera is fixed to the
table; the finished picture is turned by `lane.angle` in picture px about the room centre (the screen matrix is
`screenMatrix(lane) * pictureMatrix(cam)`), so a non-square screen is never squashed and host and guest join across the seam
and the gap exactly as in 2D. Letterboxed solo screens show the room continuing beyond the picture.

`screenToLane` unprojects to the plane of a resting puck's top (z = `touchZ`), so the held puck stays under the finger: the
lifted puck is drawn on the same eye ray at the raised height (bigger, nearer, same picture point).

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

Floor, rails with real height, felt sunk below the board with walls, the 2D bake as the colour of board, felt and rails
(`bakeTable`, so both views are one table), a bar lamp pair for diffuse, lacquer gloss and a faint sheen, mirrored pucks
faded by height and masked to the board in the lacquer (no stencil, no depth write for the board top), two soft blob shadows
and a contact shadow per puck, brass body and domed resin cap (veins and brass inlay baked from the 2D painter, lamp is real
light), tipping into the gutter with a real tilt, flat slate value tags per reader, brass rings round counted pucks, seam
target as a 2D overlay texture. ACES tone map. No shadow map. Redraw only on a changed signature (animates while a hand puck
pulses or a summary shows).

## 5. Known limits

The 2D bake has soft lamp "pools" painted in; in perspective they read as pale smudges on the board. A bake option without
them (in `view.js`) would clean it up.
