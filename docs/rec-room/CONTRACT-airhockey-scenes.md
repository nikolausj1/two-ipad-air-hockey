# Air Hockey in Rec Room: scenes (round of 2026-12-23)

Written by the lead. The owner, 2026-12-23: "create a arcade and retro versions of air hockey. Also
... modify the existing version to be more 'cosmic'. make sure the arcade and retro are realistic. i
want it to look amazing. this is the only realitme non turn taking game we have - it needs to look
completly real. textures, shading, shadows, everything. make it amazing. all versions."

Air Hockey gets three scenes, in this order: **Arcade** (0, the default), **Retro** (1), **Cosmic** (2).
Cosmic is the neon rink the game has had, pushed further into Rec Room's Cosmic family. A scene is
only a picture: the play, physics, sizes, layout, modes, sounds and messages are the same in all
three, and the standalone game at `public/` is not touched.

## 1. Files and who owns them

| File | Owner | What |
| --- | --- | --- |
| `public/recroom/games/airhockey/core/view.js` | lead | The shared view, with the skin hooks of section 3 (a declared patch, `core/patches/view.js.patch`; `node tools/airhockey-core-check.mjs` must pass). Nobody else edits it. A missing hook: tell the lead. |
| `games/airhockey/scenes/index.js` | lead | `LOOKS`, `LOOK_IDS`, `DEFAULT_LOOK`, `lookIndex(i)`, `skinFor(i)`. |
| `games/airhockey/scenes/arcade.js`, `retro.js`, `cosmic.js` | one worker each | `export function createSkin()` returns a fresh skin object (section 3), or null to play in the view's own picture. One skin per view: a skin may keep bitmaps and state. A scene may add its own files beside it, named `arcade-*.js` and so on. |
| `games/airhockey/scenes/bake.js`, `paint.js` | bake worker | The GPU lighting bake and 2D painting helpers (`docs/rec-room/CONTRACT-airhockey-bake.md`). Skins import them; skin workers do not edit them (ask the lead). |
| `games/airhockey/play.js`, `lobby.js`, `main.js`, `sw.js`, `dev/airhockey*.js` | wiring worker | `o.look`, the Scene row, the link (section 5). |
| `public/recroom/dev/ah-scene.html`, `ah-scene.js` | lead | The still page (section 4). |

## 2. What "real" means here

- The camera is straight overhead, as now. Nothing about where the rink sits on the screen changes
  (`rx, ry, rw, rh`, the frame width `fw`): a finger must stay on its mallet.
- A real table is believable because one set of lamps explains everything: the light pool on the
  playfield, the shadows the rails cast, the shine on the rail tops, the reflection of the lamp in the
  laminate, the shadows under the puck and mallets, the highlight on each mallet. Pick the lamps
  first, in world units, and drive every one of those from them. Arcade and Retro light their static
  table with `bake.js` (colour, height and material maps painted in 2D, lit once on the GPU) and fall
  back to a flat painted picture when it returns null.
- Materials need the small truths: air holes, printing that sits in the surface, wear where pucks
  and mallets really rub (in front of the goals, along the rails), scratches that only show inside
  a highlight, screws, seams, dust. No texture may tile visibly and nothing may look airbrushed.
- The moving pieces must sit on the table: a tight contact shadow plus a soft shadow per lamp that
  shifts with where the piece is, a mallet whose knob leans away from the viewer's point (parallax)
  and whose highlight slides as it moves. The viewer's point is above the table centre (on two iPads
  that is the middle of the seam), about 1.6 table widths up.
- Two iPads are one table: the two screens show two halves with the seam gap `G` of bezel hidden
  between them, so all art and light is anchored in world units and must meet across the gap. The
  guest's screen is turned 180 degrees (`kx`, `ky` negative).
- It is still a fast game. The puck must be easy to follow at full speed in every scene, the two
  players' colours must stay orange (host) and blue (guest) on their mallets, and every message and
  score must be easy to read. Realism never wins over seeing the puck.

## 3. The skin interface

`createView(canvas, role, cfg, skin)`. Every hook is optional and is called as
`skin.<hook>(api, ...)`. A drawing hook that returns `false` leaves the piece to the view (the neon
drawing); returning nothing means the skin drew it. While a hook runs all hooks are off, so calling
the view's own functions from inside a hook gives the unskinned drawing. A hook that throws is
logged once (`skin.<name>:` in the console) and the view draws the piece itself, so watch the console.
Per-frame hooks run inside `ctx.save()` / `ctx.restore()` on the main canvas (`api.ctx`), in CSS
pixels (the transform already holds the device pixel ratio, the replay zoom and the screen shake).

### 3.1 Knobs (plain properties)

| Property | Meaning |
| --- | --- |
| `bg` | CSS colour behind everything (shown at the edges when the screen shakes). Default the view's `#04060d`. |
| `blend` | The view, its effects (`fx.js`) and the twist layer draw light with `globalCompositeOperation = 'lighter'`, which vanishes on a light table. Set `blend: 'source-over'` and every such draw outside your hooks uses that instead (coloured light becomes coloured ink). Inside a hook `'lighter'` is real. Leave unset on a dark table. |
| `bokeh` | `false` hides the floating lights in the letterbox. |
| `malletGlow`, `puckGlow` | Multipliers (default 1) for the coloured glow behind a fast mallet and the white glow on a hit or fast puck. 0 turns them off. |

### 3.2 Build hooks

| Hook | When | Notes |
| --- | --- | --- |
| `init(api)` | once, before the first layout | |
| `resize(api)` | after every layout, before sprites and background | Build or reuse bitmaps here. Cache by a key of everything the picture depends on (role, screen size, dpr, W, H, mode if it matters): the view is rebuilt on every seam-gap step and scene change, and a rebuild with the same picture must cost nothing. On two iPads keep the picture independent of `G` if you can (measure lamps from the seam edge), so the gap slider does not re-bake. |
| `paintBg(api, c)` | when the static background is built | `c` is the background canvas's context in CSS px (scaled by dpr), already filled with `bg`. Paint the whole screen: room floor or letterbox, the table's outside, rails, playfield, printed art. Do NOT paint the goal slots: they move and change width in some modes, so `goalSlot` draws them every frame over an unbroken end rail. |
| `makePuck(api, r)`, `makePuckShadow(api, r)`, `makeMallet(api, side, r)` | when sprites are built | Return a sprite from `api.makeSprite(cssSize, (c, cx, cy) => {...})` (a canvas with `.cs`, its CSS size, drawn centred). These single sprites are also what the modes use (twin puck, decoys, glitch ghosts, the goalie, tints), so always provide them even if you draw the live pieces yourself in the hooks below. `r` is CSS px. |
| `destroy(api)` | the view is going away | Free bitmaps you do not cache (`canvas.width = 0`). |

### 3.3 Per-frame hooks (in drawing order)

| Hook | Replaces | Arguments |
| --- | --- | --- |
| `under(api, now, snap)` | nothing: a layer right after the background | Animated light on the table, twinkling stars. |
| `goalSlot(api, g, now)` | the glowing mouth cut into the end rail (drawn unclipped, over the frame) | `g = { side: 'host'|'guest', idx, top (true: at the top of the screen), w (world width, tweened), x (world x of the centre, tweened) }`. Screen: centre `api.sxw(g.x)`, edge `g.top ? api.ry : api.ry + api.rh`, width `g.w * api.scale`, depth `api.fw`. Goal time: `api.fx.state.goalFlash[g.side]` (the `now` of the last goal scored INTO this side's goal). |
| `goalInside(api, g, now)` | the colour spill, flash and light rays inside the rink at the mouth (clipped to the rink) | |
| `puckShadow(api, sx, sy, pr, k, wx, wy, now)` | the puck's one shadow sprite | `pr` drawn radius in px, `k` the sprite scale, `wx, wy` world position. Also called for the second puck in Twin Puck. `ctx.globalAlpha` is the puck's dim factor on entry; multiply, do not overwrite. |
| `trail(api, m, wMax, k, rkF, speed)` | the neon ribbon behind a fast puck | `api.trail = { x, y, f, nx, ny }`: `m` points from the puck backwards in screen px, `f` 0..1 along the trail, `nx, ny` the side normal. `wMax` ribbon half-width, `k` 0..1 speed, `rkF` rocket boost. |
| `puck(api, sx, sy, pr, k, wx, wy, now)` | the main puck sprite | Optional: the sprite from `makePuck` is usually enough. |
| `mallet(api, side, sx, sy, R, k, wx, wy, now)` | the mallet sprite (its halos and rings stay the view's) | Draw shadows, body and knob. `R` radius in px (Battle can shrink or grow it), `k` sprite scale. `api.held` is 0..1 while the local finger is down. |
| `malletTop(api, side, sx, sy, R, k, wx, wy, now)` | right after `mallet`, outside the rink's clip (added 2026-12-23) | Optional. For a body that stands over a rail: Arcade and Retro draw a solid mallet's shadow in `mallet` (clipped to the table) and its body here. The view leaves the clip and takes it again around the call, so the hook costs one extra clip a mallet. |
| `over(api, now, snap)` | nothing: a layer after the mallets, before messages | Glare, haze, a seam cue. Clipped to the rink. |
| `score(api, x, y, rot, value, label, side, idx, pop, prog)` | one score block (label, big number, progress bar) | `rot`: draw turned 180 degrees. `pop`: seconds since this score last changed (bounce it for about 0.55 s). `prog`: 0..1 toward `api.target`. The view's block is about 110u wide and 120u tall centred on `x, y` (`u = api.u`). |
| `glowText(api, str, x, y, size, fill, alpha, weight, glow)`, `plainText(api, str, x, y, size, fill, alpha, weight)`, `plate(api, w, h, y, alpha)` | the three helpers every message, label and countdown digit goes through | `alpha` already includes the fade. `ctx.textAlign` is 'center', `textBaseline` 'middle', and the origin is wherever the message is. `plate` is the pill behind a line of text, centred at x 0. Use `api.font(size, weight)` for the font string. Keep the same sizes so nothing overlaps. |
| `onEvent(api, e, snap, now)` | nothing | Every sim event: `e.k` is 'hit', 'wall', 'goal' (`e.by` the scorer), and the modes' own. For lamps that react. |

### 3.4 `api`

Live layout (re-read each call, they change on resize): `dpr, screenW, screenH, scale` (CSS px per
world px), `rx, ry, rw, rh` (the playing surface on screen), `fw` (frame width, px), `ri` (inner
corner radius), `ox, oy, ow, oh` (the frame's outer rectangle; on two iPads `oy` is -80, off the top:
the rails run off the seam edge), `hasLetterbox`, `u` (HUD unit, 1 at an 820 px rink), `kx, ky, X0, Y0`
(screen = X0 + kx * world), `visTop, visBot` (world y range on this screen).

Fixed: `role` ('solo' | 'host' | 'guest'), `solo`, `players` ('bot' | 'pass' | 'duo'), `mode`, `cfg`,
`W, H, G` (world: a half is W by H, the table is W by `bottom` = 2H + G), `puckR, malletR, goalW0,
target, fT, myIdx, labels, goals` (the live goal objects drawn on this screen), `HOST_COL, GUEST_COL,
HOST_RGB, GUEST_RGB`, `ctx`, `fx` (`fx.state.goalFlash.host|guest`, `fx.state.hitAt`).

Functions: `sxw(wx), syw(wy)`, `font(size, weight)`, `makeSprite(cssSize, draw)`,
`drawSprite(sprite, sx, sy, k)`, `framePath(c, d)` (the rink outline grown by `d` px as a subpath;
d 0 is the playing surface, d `fw` the frame's outer edge; the seam end is square and runs off
screen), `rrPath(c, x, y, w, h, rTop, rBottom)`, `rng(seed)`, `noiseCanvas(w, h, rand, lo, hi)`,
`scratch(w, h)`, `drawGlow(kind, sx, sy, radiusPx, alpha)`, `glowText`, `plainText`, `plate`,
`repaint()` (section 3.6).

Getters: `snap` (the snapshot being drawn: `p` puck `[x, y, vx, vy]`, `m` mallets
`[hx, hy, gx, gy]`, `sc`, `ph`, ...), `ui`, `held`, `dt`, `puckK`, `sprites`.

`api.base`: the view's own painters, for a skin that keeps some of them: `letterbox(c)`,
`frameShadow(c)`, `surface(c)` (calls `markings`), `markings(c)`, `band(c)`, `centreLine(c)`,
`innerShadow(c)`, `frame(c)`, `seamEdge(c)`, `makePuck(r)`, `makePuckShadow(r)`,
`makeMallet(r, light, base, dark, deep)`, `goalSlot(g, now)`, `goalInside(g, now)`, and
`glows.{white, host, guest, gold, red, green, black}` (128 px radial sprites). The view's own
background is `letterbox; frameShadow; clip(framePath 0) { surface; solo ? (G > 0 ? band : centreLine) : nothing }; innerShadow; frame; solo ? nothing : seamEdge`.

World-anchored painting: `c.setTransform(api.dpr * api.kx, 0, 0, api.dpr * api.ky, api.dpr * api.X0, api.dpr * api.Y0)` draws in world units on any screen, the guest's included (text meant for the guest's end must then be drawn turned 180 degrees in world space, as on a real table).

### 3.5 Rules

- Cost: the view's frame is about 0.2 to 1.5 ms on a desktop; a skin may add about 1 ms. No
  allocation in per-frame hooks, no `getImageData` per frame, at most about one and a half extra
  screen-sized blits a frame (animated light layers: prefer strips along the rails to whole screens).
  The still page prints the frame time.
- Memory: at most about three extra screen-sized bitmaps alive per view at device resolution; free
  the map canvases after a bake.
- `CanvasRenderingContext2D.filter` does not exist on older iPad Safari. Do not depend on it.
- Every size comes from the layout (`api.scale`, `api.fw`, `api.u`): the game runs at 820 x 1180
  (iPad, two of them), on one iPad, on an iPhone at 390 x 844, and held sideways.
- All eleven modes must stay playable and readable in every scene: bumpers, bombs, glitch, battle
  (buttons in the corners, items, shields), twin puck, moving goals, blackout, shrinking rink, turbo,
  random. Their own drawings are not the skin's job, but check each once and fix what the skin's
  choices (`blend`, text, plates) make hard to read.
- Deterministic: seed every random texture, so both iPads paint the same table.

### 3.6 A heavy picture is built in stages (Arcade and Retro)

Painting full-size maps in JavaScript and lighting them takes a few hundred milliseconds on a desktop
and may take seconds on an iPad, and the first bake can also wait for the shader compiler. The view
is built when a match starts and when the scene is changed from the menu in the middle of a rally,
on both iPads. So a heavy scene never does its work in one go:

1. `resize`: if the finished picture for this geometry key is cached, use it. Otherwise call
   `bakeWarm()` and have a stand-in ready at once (about 30 ms at most): the same table painted
   flat with plain 2D gradients, the same colours and layout as the final one, so the change later
   reads as the picture sharpening, not as a different table. The same stand-in is what a device
   without WebGL2 keeps (`bakeLit` returns null).
2. Then build the real picture as a list of steps, one step a frame, driven from `under` (it runs
   every frame): paint the maps piece by piece, no step longer than about 30 ms on a desktop, and
   bake only once `bakeReady()` is true. Sprites (puck, mallets, goal slot) are small: bake them in
   the same queue.
3. When it is done, cache it by the key, free the maps, and call `api.repaint()`: the view calls
   `makePuck`, `makePuckShadow`, `makeMallet` and `paintBg` again before the next frame. A short fade
   from the stand-in to the lit picture (drawn in `under`) is welcome.

`bake.js` in short (`docs/rec-room/CONTRACT-airhockey-bake.md` has the whole of it):
`bakeSupported()`, `bakeWarm()`, `bakeReady()`, `bakeLit(opts)`, `bakeRelease()`. In `opts` a number
called `height` is the output size and a canvas called `height` is the height map, so prefer
`{ width, height, albedo, heightMap, material, heightPx, lights, ... }`. The runner warms the bake
when the game's code loads and releases it when the game is left; a skin never needs `bakeRelease()`.

## 4. The still page

`http://localhost:8090/recroom/dev/ah-scene.html?scene=arcade|retro|cosmic|none&role=solo|host|guest`
draws one frame with the real view and re-draws on a timer (no `requestAnimationFrame`), so it is
current in a background tab. Options are listed at the top of `dev/ah-scene.js` (phase, puck and
mallet positions, `anim=1` for a moving puck and trail, `goal=host|guest` to fire goals, `mode=`).
The corner note shows the build time (first layout: sprites plus background) and the frame time.
The playable page is `dev/airhockey.html?play=bot&bot=easy&look=0|1|2`, and
`dev/airhockey-duo.html?look=` puts a host and a guest head to toe.

## 5. Wiring (the runner and the shell)

- `createPlay(o)`: `o.look` (integer, optional) is the scene to start in; out of range or absent is
  `DEFAULT_LOOK`. `play.looks` = `LOOKS`, `play.lookLabel` = 'Scene', `play.look` the index in use,
  `play.setLook(i)` returns the scene's name or `''`. As in the other games (CONTRACT-scenes section
  2): one scene for both iPads, the host decides, a guest's `setLook` sends `{ t: 'look', look }`,
  the host applies it and its `cfg` message carries `look`; the guest follows the `cfg`. A scene
  change swaps the view in place and never restarts or pauses the match.
- The view is built as `createView(canvas, role, cfg, skinFor(look))`, and the scene is part of the
  rebuild key. The skin object never goes into `cfg` (the `cfg` is sent over the link and compared).
- `lobby.js` `SCENES.airhockey = { label: 'Scene', names: ['Arcade', 'Retro', 'Cosmic'], art: ['ah-arcade', 'ah-retro', 'ah-cosmic'] }`;
  the pictures in `setup-art/` are captured from the finished scenes.

## 6. Art direction

### Arcade (0): a current coin-op table in a dim arcade

- Playfield: gloss white laminate with a tight grid of air holes. Printed art in cobalt blue and
  signal red: centre line and circle, face-off spots, goal creases, the half nearer each player
  carrying a light wash of that player's colour (orange for the host, blue for the guest), a REC ROOM
  wordmark with three stripes in the centre circle, small print near the rails. Wear of a table
  that is cleaned every night: polish swirls, puck scuffs in front of the goals and along the
  rails, hairline scratches that show only in the highlight, a little dust.
- Rails: gloss black caps with an aluminium trim line, an inner wall of milky polycarbonate lit from
  behind by LED strip (orange along the host's half, blue along the guest's), moulded black corner
  blocks with hex bolts.
- Light: the room is dim and cool. The table lights itself: the LED rails (tube lights) and a cool
  white light bar overhead. The glossy playfield mirrors a ceiling of neon tubes and light panels,
  softly. Exposed like a photo of a lit table in a dark room, so the white reads as a luminous
  mid-tone, never blown out.
- Alive: the LED rails breathe slowly; a goal fires a red strobe in that goal slot for about a
  second and the rails flash the scorer's colour; a hard wall hit kicks the nearest strip.
- Pieces: a glossy red puck; translucent tinted polycarbonate mallets, orange and blue, with a
  darker knob and a felt pad ring.
- Scores and words: LED dot-matrix digits that glow up through the playfield from underneath, so
  the puck slides over them; messages on smoked acrylic with white LED-like lettering.
- Outside the table (where the screen leaves room): the cabinet's apron edge, then dark arcade
  carpet far below, out of focus.

### Retro (1): an early-1970s table in a wood-panelled basement, at night

- Playfield: off-white melamine, unevenly yellowed, air holes on a wider square grid. Screen-printed
  in two inks, burnt red and navy, slightly faded and a hair out of register: centre line, centre
  circle, goal arcs, a 1970s REC ROOM mark (rounded display lettering, three stripes in orange,
  mustard and brown), a line of small caps. Fifty years of play: scuff arcs in front of the goals,
  printing worn thin where mallets slide, chips, a ring from a glass, scratches that the lamp picks out.
- Rails: solid walnut with a rounded-over edge and satin varnish, grain running along each rail,
  mitred corners under chrome corner brackets with slotted screws, an inner rebound strip of brushed
  aluminium with a small screw every so often, a few dents.
- Light: one warm hanging billiard lamp over the middle of the table, and a low amber room. A bright
  pool in the middle falling off toward the goals, long soft shadows from the rails, the lamp's warm
  rectangle reflected in the laminate.
- Alive: almost nothing, which is the point. A small red jewel lamp by each goal glows when that
  goal is scored on and fades like a filament.
- Pieces: a matte black puck with a fine turned groove and worn edge; moulded opaque mallets in
  burnt orange and teal blue, a little scuffed, with a white felt ring.
- Scores and words: numerals that look screen-printed on the table in the navy ink, under the gloss;
  messages as embossed label tape or a cream card with dark brown lettering.
- Outside the table: the walnut apron, then orange-brown shag carpet far below, dark and out of focus.

### Cosmic (2): the neon rink, pushed into Rec Room's Cosmic family

Rec Room's other Cosmic scenes are blacklight rooms: black and deep violet, neon tube lines in cyan,
magenta and UV yellow, star specks (`setup-art/bowl-cosmic.jpg`, `hoops-cosmic.jpg`,
`darts-cosmic.jpg`). Air Hockey's Cosmic keeps the game's neon energy and goes to space.

- Playfield: black glass over deep space: nebula clouds in violet, magenta and teal, a dense star
  field with a few bright stars, a faint spiral galaxy under the centre circle. The rink's markings
  are neon lines with bloom and a soft reflection in the glass.
- Frame: dark gunmetal with neon tube inlays, magenta and cyan, pulsing softly.
- Alive, cheaply: a few dozen twinkling stars, a slow drift, a shooting star now and then.
- Pieces: a UV-white puck like a comet, the neon trail in cyan to magenta with star dust; the
  mallets stay orange and blue as neon-ringed glossy discs.
- Goals: glowing portals in each player's colour. Effects stay additive (a dark table).
- Outside the table: the star field carries on.

## 7. As built (2026-12-23)

**Files.** `scenes/arcade.js` with `arcade-table.js`, `arcade-pieces.js`, `arcade-led.js`; `scenes/retro.js`
with `retro-table.js`, `retro-pieces.js`, `retro-type.js`; `scenes/cosmic.js` with `cosmic-sky.js`. All are
in `sw.js`'s offline list, with the three set-up pictures `setup-art/ah-arcade.jpg`, `ah-retro.jpg`,
`ah-cosmic.jpg` (400 x 300, the host's end with a moving puck, cut from the still page with
`__scene.paused = true`).

**Where it differs from the plan above.**

- Arcade's staged build runs on its own timer, not from `under` (section 3.6 said one step a frame).
  A page that draws few frames, such as a hidden browser pane, then still gets its finished table.
  The timer is cleared in `destroy`. Retro still steps from `under`.
- Both stand-ins are now close to the finished table in colour and brightness, so the swap reads as
  the picture sharpening. Arcade's first stand-in had a blue half and an orange half; that is gone.
- Arcade's goal strobe steps every 180 ms, slower than first written, to stay clear of fast flashing.
- Arcade's rail flashes are painted overlays, not baked.
- Arcade and Retro draw their own serve chevrons and "grab me" rings under the view's pale ones (from
  `under`), in ink that shows on a light table.
- Both light tables lay out the REC ROOM marks so the view's mode label lands in a clear band.

**Found by the tester's sweep and fixed the same day.**

- The Menu button (faint white, top left) vanished on the light tables. `scenes/index.js` exports
  `lookIsLight(i)`; `play.js` sets the body class `rr-ah-light` when the view is built, and the button
  gets a dark chip there (it also shows in Blackout, where the light table goes dark).
- Retro, Shrinking Rink: the part of a score the dark band covers is printed in cream ink.
- Arcade, Battle: the opponent's LED score box is 74% size and nearer the rail while the item pill
  shows, so the two never overlap. The rail print shortens or drops out where a screen has no room.

**Left as the view draws them** (no hooks this round): Battle's item buttons, confetti colours, Glitch
colours, the brass bumpers, the thin ring round the countdown digit. They look more modern than the
Retro table around them.

**Measured on a Mac (820 x 1180 at 2x).** One frame of the whole view, in a live match against the
computer: about 0.3 to 1 ms median and under 2.5 ms at worst in every scene. First build of a table:
Arcade about 56 short steps and a 17 to 38 ms bake; Retro about 210 to 245 ms of painted steps (longest
27 ms) and one bake of about 83 ms.

**Not checked:** real iPads and iPhones, Safari, offline use through the service worker.

## 8. Mallet options (2026-12-23)

The owner found the Arcade and Retro mallets unconvincing and asked for four to choose from, then picked
Tournament for Arcade and Clear for Retro (8.1). Cosmic is not affected.

**What was built.** Each mallet is a true solid, drawn live in one small WebGL2 canvas and laid into the
view's canvas from the `mallet` and `makeMallet` hooks. The foot is always exactly the circle the game
plays with. Lamps, ceiling, exposure and the table's picture come from the same `room()` / `roomOf()` that
lit the table, with Arcade's light bar made 1.9 times wider so its reflection can be seen.

| Style | Arcade | Retro |
| --- | --- | --- |
| 1 Classic | glossy one-piece moulding, tall round grip | the same shape, satin, scuffed, dust in the dish |
| 2 Tournament | low, thick wall, broad grip with a thumb dimple | the "sombrero": flat grip, ridged brim |
| 3 Clear | orange or blue acrylic that bends the table under it | amber or blue-green resin with a ball grip |
| 4 Two-tone | coloured body, black rubber band, spun aluminium cap | wood handle with a painted band, brass collar, thick felt |

**Files.** `scenes/mallet3d.js` (renderer and each table's style), `mallet-shapes.js` (outlines, materials,
distance field), `mallet-glsl.js` (shaders). All three are in `sw.js`'s offline list.

**API.** `scenes/index.js` exports `MALLET_STYLES`, `malletStyle(table)` (the style `'arcade'` or `'retro'` draws:
`TABLE_STYLE` in `mallet3d.js`) and, for the dev pages, `setMalletStyle(n)`: 0 to 4 puts one style on every table,
anything else gives each table its own again. Nothing is saved. A change shows on the next frame. Dev: `ah-scene.html?mallet=N`, `airhockey.html?mallet=N`, `__ah.setMallet(n)`,
and the lab, `ah-mallets.html?scene=arcade|retro` (`move=1`, `at=middle|corner|rail`, `styles=0,1,2,3,4`).

**Cost.** One mallet is about 150,000 to 180,000 pixels at 820 x 1180 and 2x, body and shadow layer together.
The body has at most 180 pixels to a radius. Measured GPU time on a Mac: about 0.4 to 0.7 ms a mallet, 0.9 to
1.2 ms for Clear. Step limits: 40 to find the surface, 14 for each lamp's shadow on the mallet, 14 for a
reflection, 18 for each light sample's shadow on the table; Clear follows a ray through up to 7 surfaces, 22
steps each. A mallet that has not moved is not drawn again. Building a style takes about 15 to 55 ms, once.

**Fallback.** No WebGL2, a refused shader or a lost context: today's sprites, and one console line that starts
with `mallet3d:`. After a lost context the renderer starts again by itself, up to twice.

**Known limits.**

- A mallet's shadow is clipped to the rink; its body is not (the `malletTop` hook, 2026-12-23). Before that a
  mallet pushed into a corner was cut square on two sides. In Blackout the sliver of a body that stands over a
  rail is not darkened.
- Clear bends the table's still picture: scores and the puck do not show through it.
- Clear's outer wall shows some fine broken lines, and a small patch of them can appear on the grip.

**Not checked:** iPad, iPhone, Safari, a Mac's software renderer, and all eleven modes (Battle, Glitch and Twin
Puck were looked at as stills).

### 8.1 The owner's picks (2026-12-23)

**Arcade: 2 Tournament. Retro: 3 Clear.** Chosen on the review board (8.2) after a day with a trial row in the
in-game menu on the owner's devices. The row, its `play.js` members and the saved choice are gone; each table
draws its own style with no setting. Cosmic keeps its own mallets. The other three styles and the scenes' own
sprites stay in the code (the sprites are the fallback) and can be seen with `?mallet=N` on the dev pages.
A device that used the trial row may still hold `recRoom.airhockey.mallet.v1` in its storage; nothing reads it.
The set-up pictures `setup-art/ah-arcade.jpg` and `ah-retro.jpg` were retaken with the picked mallets.

**Checked** (headless Chrome on a Mac GPU): both tables from the real lobby and on the two-device page with no
page errors, the menu without the row, mallets round in all four corners, 60 frames a second in a live match.
**Not checked:** an iPad or iPhone (frame rate, heat), Safari on a device.

### 8.2 The review board (2026-12-23)

`public/recroom/dev/mallet-review/` is a page for choosing: a live stage (`stage.html`, `stage.js`: the
mallet lab's drawing, one table at a time, in a frame), a row for each option with a still picture on each
table (`img/`, taken from the stage with `__stage.picture(n)`), and Pick buttons kept in the browser only.
`build.sh` copies the Air Hockey code the stage imports into `proto/` and takes `review.css` from
`dev/review/index.html`; both are generated and ignored by git. The stage stops the window's `resize`
event before the view hears it, since the view would wipe the table's picture and nothing draws it again.
Checked in headless Chrome on a Mac at desktop and phone sizes, light and dark. Not checked on a phone or iPad.

## 9. The Cosmic sky moves (as built, 2026-12-24)

The owner, of every Cosmic scene: "let's have the nebula, galaxies, and shooting stars animate a bit to make it look more interesting. Enough to notice it. Feel free to push it a bit for effect - we can always dial it down later if we find it distracting."

- **One number:** `scenes/cosmic.js` exports `COSMIC_MOTION` (1 as shipped, 2 double). At 0, and with reduced motion, the skin runs the code it had before: a still nebula, the slow galaxy and a shooting star every 11 s.
- **How:** one noise tile is made once on the GPU. A small WebGL layer reads it through sliding offsets, so the clouds roll and change shape. It makes four pictures a second and the 2D canvas cross-fades them, because handing a WebGL picture to the 2D canvas every frame cost 5 to 13 ms. Without WebGL, or after a lost context, the clouds are still.
- **Speeds:** clouds about 4% of the table's width a second, breathing 15% over 10 s; the galaxy one turn in 50 s (its inner part in 31 s); a shooting star every 5.5 s on average (4 s across two devices), a big one every 30 s. Shooting stars dim near the goals and near the puck.
- **Two devices:** clouds, stars and galaxy join at the seam. The clock is `Date.now()`, so two iPads whose clocks differ are out of step by that much.
- `cosmic-sky.js` gained functions; its old exports are unchanged (Pop-A-Shot uses `paintGalaxy`). `dev/ah-scene.html` takes `motion=<number>`.

**Checked (2026-12-24):** the core check and the smoke test; the game in headless Chrome with no errors (lead and builder); stills of six of the eleven modes. Live play costs 0.4 to 0.6 ms of CPU a frame, as before; building the table fell from about 145 ms to 82 ms. **Not proven:** a steady 60 frames a second (57.6 on average over 8 s on a heavily loaded Mac). **Not checked:** an iPad, Safari, the other five modes.

**Known weak points:** the brightest cloud reaches about 168 of 255, near the seam or the corners (the puck is far whiter). Small shooting stars are easy to miss. Dust no longer hides stars.

