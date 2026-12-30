# Rec Room: scenes, and choosing one before the game starts

Round of 2026-12-16. Written by the lead; the per-game details are in each game's own contract.

## 1. What a scene is

A scene is a game's whole look: the place, the light, the paint. Each game that has scenes has exactly
three, and the game's `tuning.js` exports their names, in order, as `LOOKS`.

| Game | `LOOKS` | Row label (`lookLabel`) |
| --- | --- | --- |
| Bowling | Fifties, Seventies, Cosmic | Scene |
| Darts | Pub, Arcade, Cosmic | Scene |
| Cornhole | Backyard, Beach, Cosmic | Scene |
| Pop-A-Shot (hoops) | Classic, Retro, Cosmic | Scene |
| Air Hockey (`games/airhockey/scenes/index.js`) | Arcade, Retro, Cosmic | Scene |

Shuffleboard and Skee Ball have no scenes. (Shuffleboard has a view switch instead: section 4.)

## 2. The runner's side (every game with scenes)

`createPlay(o)`:

- `o.look` (integer, optional): the scene to start in. When it is an integer in range it wins over
  anything saved. The shell passes the lobby's choice on the host and on one device, and the host's
  `cfg.look` on a guest.
- `play.looks` the names, `play.lookLabel` the row's label, `play.look` the index in use.
- `play.setLook(i)` returns the scene's name, or `''` when `i` is no scene. It may be called at any
  time, also mid-game.
- Two iPads: the scene is one for both. The host decides; a guest's `setLook` asks the host
  (`{ t: 'look', look }`), the host applies it and tells both tables. The `cfg` message carries `look`.
- A scene change never restarts the game or moves anything: the same board, bags, balls and physics.

## 3. The shell's side (the lead's: lobby.js, index.html, main.js)

- The set-up screen has one row, `#setup-look-row`, three buttons, shown for the four games above with
  that game's label and names. The choice is kept per game in the lobby's settings (`looks[game]`).
- Pop-A-Shot gets a set-up screen (it had none): the scene row, then Start.
- Cornhole's "Where" row is gone: the scene row replaces it, and the menu's "Board paint" row becomes
  "Scene".
- A scene changed from the in-game menu is written back to the lobby's settings, so the next game
  starts in it.

## 4. Shuffleboard's view

Menu row "View: Overhead | First person" (default Overhead). One for both iPads (it is in the host's
tuning, `view3d: 0 | 1`). The first-person view is `games/shuffleboard/view3d.js`
(CONTRACT-shuffle3d.md).

## 5. As built (2026-12-16)

- The first-person canvas is created by `main.js` `syncView3d()` only while `tuning.view3d` is on, and its
  CSS size is set there (`sizeView3d()`): the view sets only the bitmap, which is larger than the screen
  on any iPad. A guest asks with `{ t: 'view', v }`; the host changes its tuning and both follow the `cfg`.
  If WebGL2 or the module is missing the overhead view stays and a line says so. `sw.js` lists the two
  modules in CORE because they are the only ones loaded on demand.
- Pop-A-Shot on two iPads has a host-only menu row "Camera: Flat | Angled | Deep" (`HOOPS_CAMS` in
  `main.js`): three sets of the `duo*` camera numbers, applied through `play.setTuning`, so they take
  effect between games and are kept on the host. Flat is the picture as shipped and the default.
- The screen stays on through `wake.js`: the Screen Wake Lock API, asked for again at every touch and
  whenever the system lets go, and a silent looping video (inside the file as a data URI) where there
  is no API or a Home Screen app is refused. The in-game menu says which of these is happening. None
  of this was checked on a real iPad.
- Checked with two browser tabs paired as a real table: the scene chosen on the set-up screen reaches
  the guest, a guest's change of scene or view reaches both, and a flick in the first-person view
  crosses the seam.

## 6. Shuffleboard's view on the set-up screen (2026-12-16)

- Shuffleboard's set-up screen has the same row as the scene games, `#setup-look-row`, labelled `View`
  with two buttons, `Overhead` and `First person` (the third button hides itself). `SCENES.shuffleboard`
  in `lobby.js` has `saved: TUNING_KEY, field: 'view3d'`, so before this iPad has chosen, `lookOf` shows
  the view the game last used. `TUNING_KEY` is exported by `lobby.js` and used by `main.js`.
- The choice is kept like the others, in `settings.looks.shuffleboard` (0 Overhead, 1 First person), and
  it travels as `session.look` / `choice.look`.
- When a shuffleboard game starts on the iPad that owns the tuning (one iPad, or the host of two),
  `launchGame()` in `main.js` sets `tuning.view3d` from `session.look` and saves it before the table is
  built, so the first `cfg` already carries it. A guest never applies it: it takes the view from the
  host's `cfg`, as before.
- A view changed in the in-game menu (or by the host's `cfg` on a guest) is written back to
  `settings.looks.shuffleboard` by `rememberLook()`, so the set-up row shows it next time.

## 7. Styles: a second choice beside the scene (round of 2026-12-17)

The owner, 2026-12-17: every new way of playing a game is an option beside the one that exists, never a
replacement, and it is chosen on the set-up screen before the game as well as in the in-game menu.
A "style" is that choice (shown to the player as the View row, with the same label in every game): a different machine, camera or physics for the same game. It is separate from
the scene, and every style of a game must work in all of that game's scenes.

| Game | `STYLES` (in order) | Row label (`styleLabel`) | Default | Where |
| --- | --- | --- | --- | --- |
| Pop-A-Shot (hoops) | Close up, First person | View | 0 | one iPad and two (two cameras on the Own hoop machine; Flat and One view were removed, CONTRACT-hoops section 43) |
| Bowling | Overhead, First person | View | 0 | one iPad and two |
| Darts | Overhead, First person | View | 0 | one iPad and two |
| Skee Ball (alley) | Overhead, First person | View | 0 | two iPads (one iPad keeps its menu row and `recRoom.alley.machine`) |
| Cornhole | Near, Far | View | 0 | one iPad and two (Far: the board stands 2.8 m out and a lower camera sees down the yard; a change in mid-game starts a new game; CONTRACT-cornhole, "As built: the Far view") |

Shuffleboard has no style row: its view is the scene row, now three names, `Overhead`, `First person`,
`Long table` (tuning `view3d`: 0, 1, 2; CONTRACT-shuffle3d.md).

### 7.1 The runner's side

`createPlay(o)`:

- `o.style` (integer, optional): the style to start in. When it is an integer in range it wins over
  anything saved. The shell passes the lobby's choice on the host and on one device, and the host's
  `cfg.style` on a guest. Out of range or absent: the default of the table above.
- `play.styles` the names (exactly the table's), `play.styleLabel` the row's label, `play.style` the
  index in use. A runner with one way of playing on this device and mode leaves `play.styles`
  undefined (Pop-A-Shot on one iPad), and the shell shows no row.
- `play.setStyle(i)` returns a short line for the person (shown as a toast), or `''` when `i` is no
  style. It may be called at any time. If the change can be made at once it is (Darts: it is only the
  picture). If it cannot (Bowling: other physics; Pop-A-Shot: other cameras), the runner either starts
  a fresh game in the new style or applies it from the next game, and the returned line says which,
  for example `View: First person. A new game starts.` or `Style: One view, from the next game.`
- Two iPads: the style is one for both. The host decides; a guest's `setStyle` asks the host
  (`{ t: 'style', style }`), the host applies it and tells both tables. The `cfg` message carries
  `style`, and a guest builds from it.
- A style that cannot run on this device (no WebGL2, a module that will not load) falls back to style
  0 or the default, says so through `o.onNotice(text)`, and `play.style` tells the truth afterwards.

### 7.2 The shell's side (the lead's: lobby.js, index.html, main.js)

- The set-up screen has a second row, `#setup-style-row`, built like the scene row, shown for the games
  and modes of the table. The choice is kept per game in the lobby's settings (`styles[game]`) and
  travels as `session.style` / `choice.style`.
- The in-game menu shows the row from `play.styles` / `play.styleLabel` / `play.style` and calls
  `play.setStyle(i)`; the line it returns is shown. Pop-A-Shot's host-only "Camera" row and its
  `HOOPS_CAMS` are gone: Angled and Deep did not work and are removed.
- A style changed from the in-game menu is written back to the lobby's settings.
- **Skee Ball is the exception: its two machines are two runners** (`games/alley/play.js` and
  `games/skee3d/play.js`), so the shell changes them and neither runner has `styles`. On one device
  the menu's View row (`#m-machine`, buttons Overhead and First person) and `recRoom.alley.machine` are as before. On two iPads the room's set-up
  screen has the View row (so Skee Ball no longer starts straight from the games list there), the
  host builds the 3D runner when `session.style` is 1, and the 3D runner's `cfg` carries `style: 1` so
  the guest's shell builds the same one. The menu's View row shows on both iPads: the host starts
  a fresh game on the other machine for both (`hostStartGame`, a new game number); a guest sends
  `{ t: 'style', style }`, which the shell answers on the host before any runner sees it. An iPad that
  cannot run first person says so, and both fall back to the overhead view.
- Cornhole's breeze has no row. It follows the scene: on in Backyard and Beach, off in Cosmic. The lobby sends
  `wind` that way; the table keeps `match.windOn` in step when the host changes the scene (a round in play keeps
  its wind, the next round rolls by the new setting) and a guest reads it from the host's state.
- Only two labels name a picture row, in every game and in the menu: `Scene` and `View`. The Scoring button
  is gone from the menu; shuffleboard always plays Difference.
- Darts' bounce-outs are a button in the in-game menu (`#m-bounce`), from `play.bounceOuts` and
  `play.setBounceOuts(on)`. Off by default; not on the set-up screen.

## 8. Shuffleboard has a scene: Classic and Cosmic (as built, 2026-12-24)

The owner: "shuffle board: add cosmic theme". This replaces what sections 4 and 6 say about Shuffleboard's row: its Scene row is now a real scene, and its view is a View row like the other games'.

- **The scene** is `scene` in Shuffleboard's tuning (`public/recroom/tuning.js` `sanitizeTuning`: 0 Classic, 1 Cosmic, anything else 0), saved and sent with `view3d`, so both devices show one scene. A guest asks with `look`; the host's `cfg` answers. A change in the middle of a shot waits until the puck stops (the toast shows at once). Settings saved before today mean Classic, and a saved view carries over.
- **Shell:** `lobby.js` has `SCENES.shuffleboard` (Classic, Cosmic; pictures `setup-art/shuffle-classic.jpg`, `shuffle-cosmic.jpg`) and `STYLES.shuffleboard` (Overhead, First person), with `stylesRev` 3. `main.js` carries the launch, the two menu rows, the guest's ask and the scoreboard's class; `style.css` has the Cosmic scoreboard.
- **Files:** `games/shuffleboard/theme.js` exports `LOOKS = ['Classic', 'Cosmic']`, the Cosmic palette and `COSMIC_MOTION` (1 as shipped, 0 still, 2 double). The Cosmic code loads on demand the first time the scene is Cosmic: `cosmic-table.js` (Overhead), `cosmic-3d.js` (First person), `cosmic-sky.js`, `cosmic-fx.js`; all four are in `sw.js`. Physics, rules, the computer and the sounds are unchanged.
- **The look:** smoked glass over a moving nebula and two galaxies; neon rails, lines and numerals; a neon scoreboard. Pucks are ice white-cyan and dark with a magenta rim (they differ by lightness). First person stands the same table on a neon grid floor. Under the pucks: a trail behind a sliding puck, a ring where two knock, a burst for a puck that stops in the 3, a fizzle in the gutter. Overhead on two devices is one sky across both screens, on `Date.now()`.

**Checked (2026-12-24):** the smoke test (113, two new checks), the three shuffle tests and the table test (builder); Classic compared before and after (15 of 18 frames identical; the three one-device first-person frames already varied between runs); a fake-link pair and the seam; the seven other games' rows and menus (builder). Cosmic in both views and Classic in First person started through the real lobby with no errors, with Darts and Bowling beside them (lead). All four pairs held 60 frames a second on the Mac (builder: 8.3 to 11.4 ms a frame including a read-back). **Not checked:** an iPad, Safari, the fallback without WebGL, a guest rejoining, stillness under reduced motion, shooting stars staying off the seam.

**Known weak points:** in First person on one device the far pucks are small and the dark ones blend with the numerals. The nebula is bright under the waiting puck. The knock ring is faint. The View pictures, the toast and the menu button keep the Classic look.


## 9. Skee Ball has a scene: Classic and Cosmic (round of 2026-12-29)

The owner: "add cosmic to skee ball". Written by the lead before the build; "as built" notes go at the end.

### 9.1 Who owns what

- `games/alley/**` (Overhead, one device and two): the alley builder.
- `games/skee3d/**` (First person, one device and two): the 3D builder.
- `lobby.js`, `main.js`, `index.html`, `style.css`, `sw.js`, `setup-art/`: the lead. Builders do not touch them; a
  builder that adds a module loaded on demand names it in its report so the lead lists it in `sw.js`.
- Neither folder imports from the other (as now). Each keeps its own copy of the Cosmic palette.

### 9.2 The runner's side (both `games/alley/play.js` and `games/skee3d/play.js`, section 2's contract)

- Each `theme.js` exports `LOOKS = ['Classic', 'Cosmic']` and `COSMIC_MOTION` (1 as shipped, 0 still, 2 double).
- `createPlay(o)`: `o.look` 0 or 1 starts in that scene (anything else: 0). `play.looks` (the names),
  `play.lookLabel` (`'Scene'`), `play.look`, `play.setLook(i)` (returns the name, or `''` for no scene; at any
  time, also mid-game; never restarts a game or moves a ball).
- Two iPads: one scene for both. The host decides; a guest's `setLook` sends `{ t: 'look', look }`, the host
  applies it and tells both. The runner's `cfg` message carries `look`, and a guest that is built from a `cfg`
  starts in it (the shell passes `o.look` from `cfgMsg.look`).
- Neither runner saves the scene: the shell keeps it (`settings.looks.alley`) and passes it in.
- Classic must stay exactly as it is: same pixels, same frame cost. Cosmic code loads on demand the first time
  the scene is Cosmic (as Shuffleboard's `cosmic-*.js`), and a failure to load keeps Classic and says so through
  `o.onNotice`.
- Physics, rules, scoring, tickets, sounds and the computer of the link are unchanged.

### 9.3 The look (both views show the same machine, so both follow this)

The collection's Cosmic, as Shuffleboard's (`games/shuffleboard/theme.js` `COSMIC`, values to copy): cyan
`[64, 236, 255]`, magenta `[255, 62, 206]`, violet `[150, 104, 255]`, lime `[226, 255, 96]`, amber
`[255, 176, 72]`, white `[240, 250, 255]`, smoked glass `[5, 5, 20]`, background `#04020c`.

- **The place:** the machine floats in deep space. A nebula and galaxies that move slowly behind it; the sky
  runs on `Date.now()` so two devices show one sky. No arcade room, carpet or other cabinets.
- **Runway:** smoked black glass, not cork: the sky shows faintly through it. Rails: black gloss with a neon
  tube, magenta on the left, cyan on the right. The ramp's lip is a line of light.
- **Board:** dark glass. Each ring is a neon tube: 10 violet, 20 cyan, 30 lime, 40 amber, 50 magenta, the two
  100 pockets white-hot with a magenta halo. Numerals are neon outlines in the ring's colour. A ring flashes
  when a ball drops in it.
- **Balls:** eight moons and a sun in place of the nine woods (same sizes, same order by ball id). The owner,
  2026-12-29: "make the other eight moons". Balls 1 to 8 are eight different moons, each easy to tell from the
  others by colour and surface, for example: a grey cratered moon, a sulphur yellow volcanic moon, a white ice
  moon with cracks, an orange hazy moon, a rust red moon, a blue-white moon with dark seas, a pale green moon
  with a great scar, a violet moon with bright rays. Moons, not planets: rocky or icy bodies with craters,
  cracks, seas and rays; no gas bands and no rings. They must be easy to see on the dark runway (each has a
  faint glow rim) and must be seen to roll (surface detail that turns).
- **The last ball is a sun** (owner, 2026-12-29: "the last ball can be a very awesome looking sun"). Ball 9,
  the last of a game, is the show piece: a white-hot core, a boiling surface of gold and orange that moves by
  itself as well as with the roll, a corona and flares that reach past its edge, and its light on what is near
  it (the rails and runway glow warm as it passes; in First person it is a real light). Its trail is fire, and
  the pocket it drops in gets the largest burst. It stays the same size for the physics and the pockets: only
  the glow reaches past the ball. While it waits in the ball return it already burns, so the player sees it
  coming. Under reduced motion the surface still turns with the roll; the boil and flares stand still.
- **Marquee, score and ball count:** neon on black glass: cyan digits for the score, magenta for balls left.
  The game's name in neon script. The red enamel front becomes black gloss with a neon trim.
- **Effects, light only (no new sounds):** a short trail behind a rolling ball, a ring of light where a ball
  lands in a pocket, a larger burst for a 100, a falling star now and then (never across the seam).
- Under `prefers-reduced-motion`, and with `COSMIC_MOTION` 0, the sky stands still and there are no falling
  stars; the trail and the pocket flash stay.
- Cosmic may be playful (owner, 2026-12-24); it must still read at once as the same Skee Ball machine, with
  every ring where it is in Classic.

### 9.6 The sun pays double (owner, 2026-12-29, after the build began)

The owner: "lets increase the point values on the cups when you grab the last sun ball." The lead's reading:

- In Cosmic only, the last ball of a nine-ball game (the sun) scores **double**: 20, 40, 60, 80, 100 and 200.
  The other eight balls, Classic, and a tie-break ball score as before. A perfect Cosmic game is 1,000.
- The rule is one function, already in `games/alley/rules.js` (added by the lead; do not change its
  signature): `pocketValue(value, nth, balls, look)` and `SUN_TIMES`. `nth` is the ball's number in the game,
  1 to 9. Every place that adds a pocket to the score calls it with the scene in force when the ball drops.
  The double belongs to the sun itself: a moon still rolling when the sun is picked up scores once.
- **The cups show it.** From the moment the sun is the ball in hand (picked up, or next up in the return
  when that is how the view shows "in hand") until it has dropped, every pocket's numeral reads its doubled
  value (20, 40, 60, 80, 100, 200), with a short flare as the numbers change, and the numerals burn in the
  sun's gold instead of their ring's colour. When the sun has dropped they go back. Both views.
- Two iPads: the host scores, as now; both devices show the same doubled numerals and the same total.
- Tickets follow the score as before (`ticketsFor`), so the sun can earn a few more.
- The pocket-by-pocket readout, the result panel and any "last ball" call-out show the doubled value.

### 9.4 As built: Overhead

- **Files** (`public/recroom/games/alley/`). Always loaded: `theme.js` gained `LOOKS`, `COSMIC_MOTION` and the palette;
  `table.js`, `play.js`, `view.js` and `glide.js` gained hooks. Loaded the first time the scene is Cosmic, by
  `import('./cosmic.js')` in `play.js`: `cosmic.js` (entry), `cosmic-sky.js`, `cosmic-balls.js`, `cosmic-machine.js`,
  `cosmic-fx.js`, `cosmic-front.js`; they also use `gl/kit.js`. If any fails, or there is no WebGL2, the scene stays
  Classic and `o.onNotice` says so.
- **How it draws.** One hidden WebGL2 canvas makes the sky and a sheet of the nine lit balls each frame, copied into
  the game's 2D canvas. The machine is baked once by `cosmic-machine.js` from Classic's own layout, so every ring and
  plate is where Classic has it. `view.setScene(cosmic | null)` swaps the scene; Classic's paths do not change.
- **`look` in the runner.** The table owns it, because the sun's pay depends on it: `table.look`, `table.setLook`. The
  host applies a change at once and sends `{ t: 'look', look }`; a guest sends the same to ask, and the host always
  answers. `cfg` and `state` carry `look`; a guest takes it at once, even with a ball rolling.
- **Which ball is which.** `table.nthOf(id)` is a ball's number in the run. A ball that comes back "too soft" keeps its
  number, so there is always one sun. A tie-break ball is a moon, since it pays once.
- **The sun's double** (9.6). `score` events keep `value` (the pocket) and add `pays` (what it scored); the sounds and
  the tickets' "a 100" lines still go by the pocket. `table.sunUp` says when the pockets show their doubled numbers:
  the sun is rolling, or is in hand, or is next with nothing else moving. `{ t: 'sun', e, i, on }` tells the other
  device that the roller has it in hand.
- **The result's front** has a Cosmic face too (`glide.js` takes it from `o.skin()`). The CSS front, used only where
  WebGL2 is missing, stays Classic; Cosmic needs WebGL2, so the two do not meet.
- **Checks.** `tools/recroom-alley-cosmic-test.mjs`; by eye, `public/recroom/dev/alley-cosmic.html`.

### 9.5 As built: First person

- **Files** (`public/recroom/games/skee3d/`). Always loaded: `theme.js` gained `LOOKS`, `COSMIC_MOTION` and the
  palette; `table.js`, `rules.js`, `play.js`, `playduo.js`, `hud.js` and `view.js` gained hooks. Loaded the first time
  the scene is Cosmic, by `import('./cosmic-view.js')` in `view.js`: `cosmic-view.js` (entry), `cosmic-glsl.js`,
  `cosmic-art.js`, `cosmic-sky.js`, `cosmic-balls.js`, `cosmic-fx.js`. If any fails, the scene stays Classic and
  `o.onNotice` says so; choosing Cosmic again tries again.
- **How it draws.** The same canvas and the same meshes as Classic (`machine.js`), so every ring, rail and button is
  where Classic has it. `view.setScene(i)` picks the scene and `view.draw` hands the frame over at its top; Classic's
  own path does not change. Order: sky, the balls mirrored in the glass, the smoked glass, the solid parts, the
  balls, then light only. There is no shadow map, room or neighbour machine, so a frame costs less than Classic's.
- **The sun is a light.** Its place and strength go to every shader of the machine, the board and the other balls. It
  burns in the ball return at half strength, and its light stays for a moment in the pocket it fell in. For the last
  ball the neon goes down (`lights.js` `dim`), so the sun has the machine.
- **`look` in the runners.** One device: `play.js` keeps it. Two: the table owns it (`table.look`, `table.setLook`);
  a guest sends `{ t: 'look', look }`, the host applies it and sends `cfg` and `state`, which both carry `look`. A
  host that cannot load Cosmic puts both devices back on Classic; a guest that cannot shows Classic alone.
- **The sun's double** (9.6). A `drop` keeps `value` (the pocket) and adds `pays` (what it scored); the host's sum
  counts. Sounds, the hot hand and the tickets' "a 100" lines go by the pocket. `scene.sunHand` tells the view to show
  the doubled numbers: from when the eighth ball has dropped until the ninth has. A thousand points gets a fourth
  digit on the sign, and the saved best may now be 1000.
- **Which ball is which.** The number of balls that have dropped, so one that comes back stays the same moon.
- **Checks.** `tools/recroom-skee3d-cosmic-test.mjs`; by eye, `dev/skee3d.html?look=1` and `dev/skee3d-duo.html?look=1`.
