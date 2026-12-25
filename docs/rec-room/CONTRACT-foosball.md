# Rec Room, game nine: Foosball (contract)

The owner asked for it on 2026-12-24: "lets add foosball as a game", and then "Make sure you consider
cosmic, old school / retro, and normal or arcade versions." This file is what the builders work from.
Sections 1 to 9 were written before the build; "As built" sections are added by whoever builds each part.

Ping Pong (game eight, `docs/rec-room/CONTRACT-tabletennis.md`, `public/recroom/games/tabletennis/`) is
the nearest relative and the pattern to follow for files, the view's way of drawing, the runner's
options and the shell's wiring. Air Hockey (`CONTRACT-airhockey.md`) is the pattern for two devices:
one device runs the match, the other sends its hands and draws.

## 1. What the game is

Table football for two, in real time, on a real table: eight rods, eleven men a side (1 goalie, 2
defenders, 5 midfielders, 3 attackers), a 35 mm ball. On two devices laid end to end the table lies
across both screens with the **halfway line at the seam**; each player sits behind their own goal.

- **Modes:** two devices (host and guest); one device against the computer; one device, two people.
- **Match:** first to 5 goals (5, 7 or 10). No win by two. The ball is served to the side that was
  scored on; the first serve of a match goes to the host, and it alternates match to match.
- **Hands:** two handles, as two hands on a real table. The **defense** handle works the goalie and the
  two defenders together, the **offense** handle works the five midfielders and the three attackers
  together. Slide to move the men across, flick forward to kick, pull back to lift the men so a ball
  can pass under. Section 6. A per-device menu row, **Handles: Two | One**, lets one finger work all
  four rods together (for small children, and as a trial for the owner to judge on a device).
- **Views** (this device's own choice): **0 Above** (straight down; the two-device view) and
  **1 Behind** (3D, from behind and above your own goal). One device with two people is always Above.
- **Scenes** (one for both devices, the host's): **0 Arcade**, **1 Retro**, **2 Cosmic**. Section 5.3.
- **Sides:** the host's men are red, the guest's blue, in every scene.
- **Name:** spelled only in `games/foosball/name.js`. Everything else says `foosball`.
- Tickets, sounds, a result card, a set-up picture for each scene and view, a ninth wall in the room.

The owner's standing wishes apply, and builders are held to them:

- Real-time 3D wherever it makes the game look and feel more real, hand-written WebGL2, no library,
  no build step, 60 frames a second on an iPad, nearly free when nothing moves.
- It has to look real: materials, light, shadows, wear. Arcade and Retro show only what a real table
  in a real room would show. **Cosmic may be playful**: effects and motion belong there, bold first
  (the sky moves, with one strength number `COSMIC_MOTION` as in the other games).
- **No code-made physical sounds** (knocks, rolls, thuds): the owner rejected them in every game. Use
  recordings (`public/recroom/recordings.js`, `public/recroom/sounds/`). Code is fine for electronic
  sounds only.
- Play gets the screen; read-outs go to the edges. The menu button stays top right.
- It must work on a tall phone as well as an iPad.

## 2. Files and who owns them

All under `public/recroom/games/foosball/` unless a path says otherwise.

| File | Owner | What |
| --- | --- | --- |
| `name.js`, `table.js` | lead | the name; the table's measurements, the rods, the axes |
| `sim.js`, `bot.js`, `tuning.js` | physics builder | ball, rods, men, rules, the computer |
| `tools/recroom-foosball-{sim,rules,bot}-test.mjs` | physics builder | node tests |
| `view.js` and any `view-*.js`, `scene-*.js` | view builder | the renderer, both cameras, three scenes, the handle pads |
| `dev/fb-scene.html`, `dev/fb-scene.js` (under `public/recroom/`) | view builder | a still page for judging the look |
| `play.js`, `link.js`, `hands.js`, `hud.js`, `sounds.js`, `result.js` | game builder | the runner, fingers, two devices, text, sound |
| `dev/foosball.html`, `dev/foosball-duo.html` and their `.js`, `tools/recroom-foosball-duo-test.mjs` | game builder | the game without the lobby |
| shell files (`main.js`, `lobby.js`, `index.html`, `sw.js`, `setup.css`, `style.css`, `tickets/payout.js`, `tickets/fanfold.js`, `menu/room7.js`, `menu/looks.js`), `menu/foosball-mini.js`, `setup-art/fb-*.jpg`, `setup-art/view-fb-*.jpg` | shell builder | wiring, the room, the pictures |

Two builders never edit the same file. A builder who needs a change in another's file says so in the
report instead of making it. **No file of another game is edited**; another game's module may be
imported as it is (Ping Pong's view imports `games/hoops/cosmic.js`), and if a foosball builder needs
a changed copy of one, the copy goes in `games/foosball/`.

This checkout is shared with other sessions. The shell files already hold Ping Pong's uncommitted
changes: add to them, never revert or reformat what is there. Nobody commits, stashes, resets or
switches branches; the lead commits.

## 3. The world (`table.js`)

Metres, seconds, radians. `x` across (0 on the centre line, never mirrored), `y` along (0 on the
halfway line; the host defends `+y` and shoots towards `-y`), `z` up from the playfield.

`TABLE`, `MAN`, `RODS`, `HANDLES` hold the measurements. A side's rods are always indexed
`0 goalie, 1 defense, 2 midfield, 3 attack`. `rodY(side, i, gap)`, `goalY(side, gap)`,
`lengthOf(gap)`, `footOf(...)`, `rodLines(gap)`, `endOf`, `other`, `handleX` do the placing.

**A rod's state** is two numbers: its slide `s` (metres of world x from centred, within
`±RODS[i].travel`) and its angle `a` (radians within `±MAN.A_MAX`; 0 hangs the men straight down,
`a > 0` swings the feet towards the other side's goal, `a < 0` back towards the men's own goal). From
`|a| >= MAN.A_CLEAR` the feet are above the ball and it rolls under.

**The seam's gap.** On two devices the strip of table under the plastic between the screens is real
table and nobody can see it. So that the ball is never fought over unseen, a two-device match is made
on a table with `gap` metres of extra playfield let in at the halfway line (`gap` = the seam in CSS px
divided by the host's Above scale in px a metre, section 5.1); both halves move `gap / 2` outwards and
the two midfield rods stand `0.15 + gap` apart. Inside that strip the playfield has a low crown that
rolls a slow ball out to one side or the other, so no ball rests under the seam. One device: `gap` 0,
a table of exactly the real size. `gap` is fixed for a match (a new seam setting takes effect at the
next match, or at once before the first serve).

## 4. The physics, the rules, the computer (`sim.js`, `bot.js`, `tuning.js`)

Pure JavaScript, no DOM, deterministic: the same state and inputs give the same result on every device.

```js
createMatch({ target = 5, first = 'host', gap = 0, seed = 1 }) -> state
step(state, dt, input) -> events[]
```

**`state`** is a plain object that survives `JSON.parse(JSON.stringify(state))`, and a copy made that
way steps exactly like the original:

| Field | Meaning |
| --- | --- |
| `t` | seconds since the match began |
| `gap` | the seam's gap, metres (section 3) |
| `phase` | `'serve'` (the ball is about to roll in), `'play'`, `'goal'` (a short pause), `'over'` |
| `score` | `[host, guest]`; `target` |
| `server` | the side the next ball is served to |
| `ball` | `{ x, y, vx, vy, spin, live }`; `live` false while it is out of play (before a serve, in a goal) |
| `rods` | `{ host: [{ s, a, vs, va } x 4], guest: [...] }`, where the rods really are (`vs` m/s, `va` rad/s) |
| `want` | `{ host: [{ s, a } x 4], guest: [...] }`, where the hands last asked them to be |
| `last` | `{ side, rod, man }` of the last man to touch the ball, or null |
| `goal` | `{ to, by, own, rod, man }` during `'goal'` and `'over'` (`own`: an own goal) |
| `winner` | at `'over'` |
| `n` | a count of goals and serves so far (a sequence number for the link) |

plus whatever bookkeeping the builder needs (`acc`, timers, the random seed's state): the whole object
is sent between devices as it is, so keep it small (no arrays that grow).

**`input`**: `{ host?: [{ s, a } x 4], guest?: [...] }`: where each rod of a side should be, now. A side
left out keeps what it last asked for. The sim clamps to travel and `A_MAX`.

- **Rods follow the hands with a limit.** A rod chases its wanted slide and angle as fast as a strong
  hand could move it and no faster (`tuning.maxSlide` m/s, `tuning.maxTurn` rad/s, with a short
  acceleration so it never jumps). The rod's own `vs` and `va` at the moment of contact are what the
  ball feels, so a jittery or late input cannot make a wild shot.
- **Ball and men.** The ball stays on the playfield (two dimensions); the men are real in three: a man
  is a body hanging from the rod's axis that swings with `a`, and whether and where his foot meets the
  ball follows from that geometry. Required behaviour:
  - a man hanging still stops or deflects the ball and takes most of its pace (a block, a trap);
  - a foot moving forward strikes it: a full flick sends it at about 7 to 9 m/s, a gentle push passes
    it to the next rod; the foot's sideways speed (the rod sliding) angles the shot and can pass the
    ball along a rod; the ball's speed is capped (`tuning.maxBall`, about 12 m/s);
  - a foot swung back strikes a ball behind the man the other way (a heel);
  - men lifted past `A_CLEAR` do not touch it;
  - **nothing tunnels**: at any allowed ball speed and rod speed the ball never passes through a man
    or a wall, and a ball squeezed between a man and a wall or between two men comes out calmly (no
    explosion, no sticking for ever).
- **Walls and goals.** Side walls and end walls with a little loss; the goal mouth is `GOAL_W` wide in
  each end wall, with posts that deflect. A goal counts when the ball's centre is a ball's radius past
  the goal line inside the mouth. The four corners have short ramps (`TABLE.CORNER`) that roll a slow
  ball back towards the field, as on a real one-goalie table.
- **Rolling.** A real ball on a real table: it slows gently (`tuning.roll`), keeps some spin off a
  glancing kick if the builder finds it adds to the feel (`ball.spin`, optional; 0 is fine).
- **Serve.** `'serve'` lasts `tuning.servePause` seconds; then the ball rolls in from a side wall just
  on the server's side of the halfway strip (alternate walls), slowly, towards the server's midfield
  rod: `{ k: 'serve' }`, phase `'play'`.
- **Dead ball.** A ball that has lain still (below `tuning.deadSpeed`) for `tuning.deadTime` seconds
  where no man of either side can reach it is taken out and served again to the side whose half it
  lay in: `{ k: 'dead' }`. Added in the build: a ball that lies still for `tuning.stallTime` seconds
  (8) is dead wherever it lies, reachable or not, so that nobody can sit on a ball and no match can
  hang (section 10).
- **Goal.** `{ k: 'goal' }`, phase `'goal'` for `tuning.goalPause` seconds, then `'serve'` to the side
  that was scored on, or `'over'` when a side reaches `target`.

**Events** (returned by `step`, in order):
`{ k: 'man', side, rod, man, x, y, speed, kick }` (`speed`: the ball's speed after; `kick`: the foot did
the work), `{ k: 'wall', x, y, speed, end }`, `{ k: 'post', x, y, speed }`,
`{ k: 'stop', side, rod, speed }` (a rod ran into its end stop, at `speed` m/s),
`{ k: 'serve', to, x, y }`, `{ k: 'dead', x, y }`, `{ k: 'goal', to, by, own, rod, man, score, x, speed }`,
`{ k: 'over', winner, score }`. Contact events are not repeated every step while a ball rests
against something.

`step` runs a fixed small step inside whatever `dt` it is given and keeps the remainder in the state,
as Ping Pong's does.

**The computer (`bot.js`).** `createBot({ side = 'guest', level, seed })` with `level` one of `easy`,
`medium`, `hard`, `impossible`; `bot.update(state, dt) -> [{ s, a } x 4]`, rod targets like a
person's. It works its four rods one by one (it is not held to the two handles). It blocks, traps,
passes forward and shoots at gaps; `easy` is slow, late and misses open goals so that a child wins;
each level loses to the next most of the time; `impossible` is as good as the builder can make it
without cheating the physics.

**Tests** (node, no browser, as `tools/recroom-tabletennis-*-test.mjs`): the ball's roll and wall
bounces against real numbers; every behaviour in the list above over grids of speeds and angles
(blocks, kicks, heels, lifted men, pass along a rod); no tunnelling and no explosion over many random
seeds at top speed; goals, own goals, serve order, dead balls, the match's end; the gap (a slow ball
never rests in the strip; a table with gap 0 and one with a gap play the same away from it);
determinism and the JSON round trip; the computer's levels against each other, and that the computer
at `easy` loses to a simple scripted "follow the ball and kick" player.

## 5. The view (`view.js`)

Hand-written WebGL2 on `gl/kit.js`, built the way Ping Pong's is (`games/tabletennis/view.js` and its
`view-*.js`): the room and the table never move and neither does the camera, so they are worked out
once, finely, and kept; the moving things (rods, men, ball, their shadows, effects, the score, the
handle pads) are drawn over that every frame under the same lamps. Use that machinery or build on it;
match or beat its quality. It creates its own canvas over the shell's.

```js
createView(stage, o) -> view
  o: { role: 'solo' | 'host' | 'guest', pov: 'host' | 'guest', view: 0 | 1, look: 0 | 1 | 2,
       gapPx, gap, pads: 'near' | 'both' | 'none' }
view.resize()                       // the stage changed size
view.draw(state, now)               // the sim's state, read only. Called every frame.
view.event(ev, now)                 // a sim event, for marks, flashes, a goal's show
view.handleAt(px, py) -> { side, handle: 'def' | 'off' } | null   // what a touch at CSS px would take hold of
view.setHeld(side, handle, on)      // a finger is on that handle (the pad shows it)
view.rodScale(side, i) -> number    // CSS px a metre across the screen at that rod's line
view.toWorld(px, py) -> { x, y } | null    // a point on the playfield
view.toScreen(x, y, z) -> { x, y }         // CSS px of a world point, for text over the picture
view.setView(i); view.setLook(i); view.setGap(gapPx, gap); view.destroy()
view.ready; view.failed; view.settled; view.canvas       // as Ping Pong's view
export function duoScale(w, h) -> px a metre of the Above picture on a w by h screen of two devices
```

### 5.1 Layouts

- **Above, two devices** (`role` host or guest). This device shows its own half from straight above,
  its player's goal towards the bottom, the halfway strip off the top edge: the screen's top edge is
  world `|y| = gap / 2`, and `gapPx` CSS px of plastic lie between the two screens. The playfield's
  width takes nearly the whole screen width (`duoScale`; the rods' ends and handles run off the sides).
  Below the goal and the cabinet's end is the **apron**: the floor of the room, on which this player's
  two handle pads lie (5.2), with the score.
- **Above, one device** (`role` solo): the whole table, `pov`'s goal at the bottom. `pads: 'near'`
  (against the computer) puts one apron under the near end and the table as large as the rest allows;
  `pads: 'both'` (two people) puts an apron at each end, the far one turned to face its player.
- **Behind** (`role` any): a perspective camera behind and above `pov`'s goal, looking down the table,
  high enough that no man hides the ball from the eye. The whole table is in view. The pads sit over
  the bottom corners of the picture.
- Height and depth must read from above: real perspective (a touch of it in Above), men that visibly
  swing, a contact shadow under the ball, shadows of rods and men on the playfield.

### 5.2 The handle pads

Each player has two pads, drawn in the scene's own style as a real handle seen from above with a
short piece of its rod: **defense on the player's left, offense on the right**, labelled small. A pad
shows what its rods are doing (the handle slides with the rods' slide and turns with their angle) and
lights a little while a finger is on it. `handleAt` answers for a pad's whole touch area (generous:
each pad owns its half of the apron) **and** for the playfield itself: a touch on a player's own part
of the field takes the defense handle near their goal and the offense handle nearer the middle (the
border is the line midway between that side's defense and midfield rods; on one device the far half
of the field is offense for the near player against the computer). With `pads: 'both'` each half of
the screen belongs to the player at that end.

### 5.3 The three scenes

One table design, three finishes and rooms. Measurements never change with the scene.

- **Arcade** (the normal one): a modern coin-op tournament table. Dark laminate cabinet with silver
  edging, a green playfield with white lines, chromed rods with black rubber handles, moulded plastic
  men in solid red and solid blue, a white ball; a dim arcade hall under hard lamps, in the family of
  Ping Pong's Arcade hall.
- **Retro** (old school): a 1970s bar or basement table. Wood-grain cabinet with worn corners and
  scuffed chrome, a faded playfield with rubbed lines, wooden handles, hand-painted men (faces, shirts,
  chipped paint) in the same red and blue, a cork-coloured ball, sliding bead scorers on the end
  boards; a wood-panelled basement under a warm lamp.
- **Cosmic**: blacklight. A dark playfield with glowing lines, men and ball that glow (hot pink-red and
  electric blue), neon edging, the moving nebula and galaxies of the other games' Cosmic behind and
  around it. Playful extras are wanted here: a comet tail on a hard shot, a burst when a goal goes in.

In every scene the score is in the picture where each player can read it from their end, and a goal
is announced so that both players can read it.

`dev/fb-scene.html?scene=arcade|retro|cosmic&view=0|1&role=solo|host|guest&pov=host|guest&pads=near|both|none&ball=x,y&rods=s,a;s,a;...&sc=a,b&gap=0.08&anim=1`
poses a state without the game, for stills. The builder judges the look from captures of it at iPad
(820 x 1180) and phone (390 x 844) sizes and keeps at it until each scene would pass for a photograph
of a table of that kind lit that way.

## 6. The hands (`hands.js`)

A finger takes hold of a handle (`view.handleAt`) and from then on works it by how far it has moved
since it landed, not by where it is: the hold is relative, so a thumb can rest anywhere on its pad.

- **Across** moves the rods. Each handle has a slide fraction `f` in -1..1; rod `i` of the handle goes
  to `f * RODS[i].travel`, so both rods reach their stops together. On the pad a full sweep is a fixed,
  comfortable thumb's travel (a tuning number, about 110 CSS px each way on an iPad, less on a phone);
  on the playfield the rod with the longer travel follows the finger one to one (`view.rodScale`).
  Left on the screen is left on the table as that player sees it.
- **Along** turns them. Away from the player (towards the other goal) is a kick, towards the player
  winds back and then lifts. The angle follows the finger (a tuning number of px a radian) so a slow
  push is a soft pass and a flick is a shot: the sim's rod chases the angle and the foot's real speed
  does the rest.
- **Letting go** leaves the slide where it is and lets the men swing back down (the wanted angle eases
  to 0).
- A side has at most one finger on each handle; a second finger on the same handle is ignored. With
  **Handles: One** every touch on a player's area is the one handle and it works all four rods.
- The setting is this device's own (`recRoom.foosball.handles`), default Two. Two people on one
  device share it.
- Output each frame: `[{ s, a } x 4]` for each side this device plays: the sim's `input`.

The numbers that set the feel (thumb travel, px a radian, how fast the angle eases back) are in the
runner's `tuningMeta`, so the shell's Tuning panel shows sliders for them.

## 7. The runner and two devices (`play.js`, `link.js`)

`createPlay(o)` with the options `main.js`'s `startRunner` builds, as `games/tabletennis/play.js`
takes them (`o.fb = { target, level }`, `o.view`, `o.look`, `o.mode`, `o.pass`, `o.bot`, `o.cfg`,
`o.send`, `o.rtt`, `o.tickets`, `o.audio` and the rest), and it returns the same members
(`frame`, `onMessage`, `onPeer`, `sync`, `resync`, `restart`, `requestCfg`, `setCalib`, `setLook`,
`setView`, `prime`, `dispose`, `underWay`, `tuningMeta` and so on). It owns the match, the view,
the hands, sound, text and tickets.

- **One device:** this device steps the sim; the computer or the second person is the guest's side.
  A menu pauses the game. Against the computer the default view is Behind.
- **Two devices:** **the host runs the match.** The guest sends its hands (`t: 'input'`, the link's
  fast lane, at most every 15 ms) and the host sends the state (`t: 's'`, the fast lane, at most every
  15 ms, with the events since the last one so none is lost). The guest shows its own rods where its
  own hands are at once, and runs the same sim forward from the newest state by the message's age
  (half of `o.rtt()`) with its own hands, so its own kicks answer at once and the ball crosses the
  seam at the same moment on both screens; a correction slides in over a few frames instead of
  jumping. Only the host decides goals, serves and the end. `cfg` (host to guest) carries
  `{ game: 'foosball', W, H, G, gap, fb: { target }, look, cal }` as Ping Pong's does; `look` and
  `sync` (guest to host) as Ping Pong's. A dropped link freezes the match with the score kept, and a
  rejoining guest takes the match up where it was. A menu does not pause a two-device game.
- **Tickets:** `payout('foosball', { goals, against, won })` through the booth, on the result card, as
  Air Hockey and Ping Pong.
- **Words:** the score; "Goal!" and whose; an own goal says so; the serve; first to N; a short first-
  time hint for the two handles; the result card (Play again, Change game) under the shell's rules
  (`waitForTickets`).
- **Sounds:** recordings only for the physical ones (ball on a man, a kick, ball on wall, the ball
  dropping into the goal, a rod hitting its stop), chosen from what `public/recroom/sounds/` already
  has as stand-ins and listed as such; a later round with the owner's ear picks real foosball
  recordings. Loudness follows the hit's speed; never louder than the other games.
- **View and scene** change in the in-game menu like the other games, and **Handles** is a row there.

`dev/foosball.html?play=bot|pass&level=..&scene=..&view=..` and `dev/foosball-duo.html?lat=<ms>`
(host and guest in two frames head to toe over a stand-in link with a delay) run the game without the
lobby, as Ping Pong's dev pages do.

## 8. The shell

Everything Ping Pong did in section 8 of its contract, for `foosball`: `RUNNERS` and the on-demand
loader in `main.js` (`fb` in `cleanChoice`, `describeChoice`, `startRunner`, a guest's `cfgMsg.fb`),
`GAMES`, `SCENES`, `STYLES` (View: Above, Behind; `def: { duo: 0, one: 1 }`, `pass: false`),
`AGAINST_BOT`, the card and the rows "First to" (5, 7, 10; default 5) and "The computer plays" in
`lobby.js` and `index.html`, `tickets/payout.js` (1 a goal, 3 the win, 5 a shutout), a ninth paper in
`tickets/fanfold.js`, the files in `sw.js`, the game's colour in `menu/looks.js`.

- **The room** (`menu/room7.js`, `menu/foosball-mini.js`): a ninth wall. The owner set the machines'
  sizes relative to each other, their distances off the walls and the rug by hand: keep all of those,
  and make room by the same kind of even change Ping Pong's eighth wall made. The miniature is a real
  little foosball table (cabinet, rods, men, handles), in the kit's style.
- **Set-up pictures:** real captures of the game (`fb-arcade.jpg`, `fb-retro.jpg`, `fb-cosmic.jpg`;
  `view-fb-above.jpg`, `view-fb-behind.jpg`), made as Ping Pong's were: a scene picture shows the
  scene, the two view pictures show the same subject so that only the view differs, and no scene
  picture looks like a view picture.
- Every place that counts the games ("eight games") says nine where Ping Pong made it say eight.

## 9. Lead's choices, open to the owner

The owner asked for the game and the three scenes. These were chosen by the lead without asking and
are easy to change: the two handles and the One switch; eleven men with one goalie; first to 5;
Behind as the first view against the computer; the pads below the goal; the extra strip of table
under the seam; a ninth wall; the ticket rates.


## 11. As built: the view

Files: `view.js` (the frame, the public object), `view-layout.js` (where everything is), `view-trace.js` (the kept
picture), `view-live.js` (shaders of what moves, shadows), `view-mesh.js` (men, rods, handles, beads), `view-score.js`
(numbers and the goal's word), `view-fx.js` and `view-sky.js` (Cosmic), `scene-parts.js` (the cabinet all scenes share)
and `scene-arcade|retro|cosmic.js`. All drawn by code: no image files.

**How it works.** As Ping Pong's view: the room, cabinet and playfield are ray traced once, a little a frame, and
kept; rods, men, ball and pads are drawn over them every frame as real 3D. Sixteen points on the three lamps throw
their soft shadows on the playfield and its walls. The shadows are kept too: a frame makes again only the bands of the
playfield that a rod which moved throws into, and a small patch round the ball. A frame in which nothing changed draws
nothing (Cosmic's sky: 30 a second, 20 while something moves). The ball rolls by the way it has really gone since the last frame; `vx, vy` only smear its markings.

**What differs from section 5**

- On the apron lies a **handle board**: a panel in the cabinet's own materials with two wells, the handles in them.
  The score is let into the cabinet's own ends, above it (Arcade lamps, Retro beads, Cosmic neon): the reader's own
  goals on their left, each number in its side's colour.
- The view **announces the goal itself** from the `goal` event ("Goal!" or "Own goal", and who scores; 1.9 s; with
  `pads: 'both'` one copy turned to each player). `words: false` in the options leaves that to the game.
- A rod's handle begins at the cabinet's edge + its travel + 16 mm, not at `ROD_OUT`: with 0.2 the long rods' handles
  would go into the cabinet at full slide. `ROD_OUT` is not used by the view.
- `handleAt` is never null once there is a picture: every place on the screen belongs to a handle.
- If frames come late for a few seconds (mean 19.5 to 31 ms, or over 36) the picture is made smaller, once a page
  load (1.7 instead of 3.0 megapixels). `adapt: false` turns that off.

**Layouts** (CSS px; a pad is its well: x, y, w, h)

| | px a metre | cabinet ends at y | pads | handle's slide each way |
|---|---|---|---|---|
| Above, two devices, 820 x 1180 | 1046 | 767 | 40,833 and 420,833; 360 x 170 | 90 |
| the same, 390 x 844 | 497 | 365 | 15,452 and 200,452; 175 x 218 | 42 |
| Above, one device, `near`, 820 x 1180 | 596 | 885 | 40,918 and 420,918; 360 x 170 | 90 |
| the same, 390 x 844 | 424 | 633 | 15,652 and 200,652; 175 x 133 | 42 |
| Behind, 820 x 1180 | 636 mid-table | | 26,1001 and 503,1001; 290 x 136 | 70 |
| the same, 390 x 844 | 363 mid-table | | 17,718 and 218,718; 155 x 95 | 38 |

On a phone the board takes the whole apron, down to a finger's width above the screen's edge, its wells are taller, and
the handle a little larger (79 px long) with less of its rod in sight, so that it slides further. Side by side, two wells
have no more than that; a much longer slide needs them one above the other, and then `handleAt` by rows.

**Members beyond section 5:** `padReach(side)` (the last column), `padRects()`, `scoreRects()` (keep text clear of
them), `layout`, `stats`, `invalidate()`, `setSky({ motion, at })`; `draw` returns whether it drew.

**`handleAt`.** Under the near cabinet end the left half of the screen is defense and the right half offense, down to
the bottom edge; at the far end of `pads: 'both'` the same, turned. On the table: section 5.2's rule. In Behind a pad
answers 30 px beside and up to 40 px above its board.

**The scenes.** Arcade: charcoal laminate, silver edges, green playfield, chromed rods, solid red and blue men, a
football; a row of video machines behind. Retro: worn walnut, rubbed lines, chipped hand-painted men with faces and
shirt numbers, turned wooden handles, a cork ball, sliding bead scorers; a panelled basement with a sideboard, a globe
lamp, records and a radio. Cosmic: neon round a glass playfield over the moving sky, glowing men that light the glass
and are mirrored in it (Behind); a comet tail from 3.2 m/s, sparks off kicks and posts, and at a goal a burst, a wave
over the glass and the neon in the scorer's colour. Less motion asked for: no tail, sparks or moving sky.

**Measured** on a busy M1 Pro (load 120 to 210) in headless Chrome, 3.0 megapixels, best of eight runs of 60 frames,
`__fb.costs()`, ms a frame. The three numbers: all eight rods and the ball moving; a match (two rods of each side and
the ball); the ball alone. The same view varied by up to 0.7 from one minute to the next with the machine's other work.

| | Arcade | Retro | Cosmic |
|---|---|---|---|
| Above, two devices, 820 x 1180 | 2.0, 1.9, 1.8 | 2.0, 2.0, 1.9 | 2.7, 2.4, 2.4 |
| Behind, 820 x 1180 | 2.3, 2.3, 2.0 | 2.5, 2.3, 2.0 | 3.0, 3.1, 2.7 |
| Above, one device, `near`, 820 x 1180 | 2.2, 2.2, 2.0 | 2.2, 2.1, 1.9 | 2.8, 2.7, 2.4 |
| Above, one device, `both`, 820 x 1180 | 2.3, 2.2, 1.9 | 2.2, 2.4, 2.1 | 2.8, 2.7, 2.2 |
| Above, two devices, 390 x 844 | 1.8, 1.9, 1.8 | 2.1, 2.2, 2.0 | 2.3, 2.3, 2.2 |
| Behind, 390 x 844 | 2.1, 2.2, 1.9 | 2.4, 2.4, 2.1 | 3.0, 2.9, 2.7 |
| Above, one device, `near`, 390 x 844 | 2.8, 2.6, 2.4 | 2.5, 2.5, 2.1 | 2.8, 2.9, 2.4 |

The first version took 3.4 to 5.9 in Arcade and Retro, 3.7 to 6.0 in Cosmic (its sky stood still by mistake),
drawn turn about with this one in the same page. Ping Pong's view there: Arcade 0.8, Retro 1.0, Cosmic 1.8. **The aim of 2 ms (Cosmic 2.4) is met in Above on
two iPads for Arcade and Retro. Elsewhere it is missed**, mostly by 0.1 to 0.5, in Behind in Cosmic by 0.7 and in Above on
one phone in Arcade by 0.8.

**Where a frame goes** (passes switched off one at a time, Behind on an iPad, all moving; Chrome's timer queries
answered about 26 ms for any pass and were no use): the canvas itself, 3 megapixels with four samples each, cleared
and stored, 0.85; the kept picture put down 0.3; the playfield's and the boards' shade 0.3; rods and men 0.6; ball
0.1; pads 0.2; the shadow pictures 0.6, much less for the ball alone. Cosmic adds its sky, 1.0, and the men mirrored
in the glass, 0.5. About 0.9 does not depend on the canvas's size. Without edge smoothing it would be 0.6 less.

**What made the first version slow, for whoever changes the view:** the men and rods were drawn with blending on and a
`discard` in their shader, so the GPU had to shade also what other parts then hid; the canvas was not cleared before
the kept picture covered it, so each frame fetched the last one's samples back from memory; the playfield's shade was
worked out for every pixel of the screen; the shadow points were 48 draws instead of 12.

Script takes 0.2 ms of a frame under that load. The picture was finished in 2 to 6 s, shown after about a quarter of
that. Memory was reckoned, not measured: about 25 MB of textures settled, more in Cosmic for its sky; the shadow
pictures are 8 MB of it.

**Checked:** pictures of every scene in both views at 820 x 1180 and 390 x 844, Above on one device in Retro and Cosmic
with `near` and `both` at both sizes, and a selection at 1280 x 800; the kept shadows after some hundred moved frames,
pixel for pixel the same as made afresh; men straight, kicking, wound back and lifted; `toWorld` against `toScreen`; changing scene and view in play
(never blank); a lost and restored context; `destroy`. **Not checked:** any real iPad or iPhone (speed above all),
Safari, `setGap` in a real pairing, the step to a smaller picture, two devices side by side, the real game's events.

## 10. As built: the physics

`sim.js`, `bot.js`, `tuning.js` and three tests: `tools/recroom-foosball-sim-test.mjs` (63 checks), `-rules-test.mjs`
(57), `-bot-test.mjs` (37; about two minutes, `node ... 12` for fewer matches). `sim.js` also exports `DT`, `REACH`,
`frontOf(a)`, `canReach(x, y, gap)`, `clamp`, `len2`, `sin`, `cos`; `createBot` returns `{ update, side, level }`.

**Time.** The step is `DT` = 1/480 s; the remainder waits in `state.acc`. Within a step the ball and the rods near it
move in hops of at most 3 mm. A ball that cannot be pushed clear makes the pressing rod give way, and slips out slowly.

**State beyond section 4's table:** `acc`; `tick` (steps so far; `t` comes from it); `since` (s in this phase);
`still` (s out of reach); `wall` (+1 or -1, where the next ball comes from); `rnd` (the dice); `kick` (who last sent
the ball on, for whose goal it is); `hit` (a touch still being felt); `quiet` (when a touch or knock may be told
again). `ball.spin` is always 0. Numbers are rounded each step, so the JSON is about 1 kB (1.2 kB at most).

**The kick.** A man is a rounded bar swinging about the rod's axis, met by a sphere on the playfield. A foot moving
into the ball sends it off at 1.66 times the foot's own speed there; a still man gives back 0.2 of the ball's. Half
of the difference in sideways speed is passed on, and the face is slightly round, so a ball met off its middle goes to
that side. The rod trails its hand by about 18 ms.

| The hand asks for | Ball |
| --- | --- |
| a push at 5 rad/s from hanging | 0.32 m/s, which reaches the next rod |
| a flick at 35 rad/s from 0.6 rad back | 3.4 m/s |
| a jump from 1 rad back to a full kick | 7.1 m/s |

**Events.** `wall` and `post` carry the speed into the wall, `man` the ball's speed after. A `man` event is sent when
the touch is over, some 6 ms late (40 ms at most, for a long push). A ball pressed against a wall by a man sends no
`wall` event.

**Differs from section 4, or was open**
- **The wings.** Beside the goalie, out of everyone's reach, the bed slopes very slightly back to the defenders
  (`tuning.wing`). Without it most balls died there. Set it to 0 for a flat table.
- **Own goals.** A shot the defender only got a touch to is the shooter's goal; an own goal is one a side sent in
  itself. So `goal.rod` and `man` may not be those of `last`. `rod` and `man` are null if nobody touched the ball.
- After a goal the ball runs on to the back of the box with `live` false.
- **The stall rule.** A ball that has lain still (below `tuning.deadSpeed`) for `tuning.stallTime` = 8 s is dead
  wherever it lies, in a man's reach too: the same `{ k: 'dead' }`, served to the side whose half it lay in. Out of
  everyone's reach it is still `deadTime` = 2 s. The state has one new timer for it, `lain`, beside `still`.
- The toe is treated as cut away near `A_CLEAR`: a full 16 mm foot would still brush the ball there.

**The computer**, 150 matches to 5 a pairing, ends changed, a third of them with a gap. "The script" is the simplest
player there is: it follows the ball and kicks when it is in front. Own goals are shares of all goals in the pairing.

| pairing | won | goals a match | own goals |
|---|---|---|---|
| medium v easy | 92% | 4.8 to 2.0 | 5% |
| hard v medium | 75% | 4.5 to 2.8 | 4% |
| impossible v hard | 89% | 4.8 to 2.2 | 6% |
| script v easy | 86% | 4.7 to 2.0 | 8%, nearly all the script's |
| script v medium | 49% | 3.7 to 3.8 | 9%, nearly all the script's |
| script v hard | 3% | 1.7 to 4.9 | 14%, nearly all the script's |

The bot avoids swinging men back, or letting them down, through a ball it sees behind them: they stay up, hold still or step
aside. It lifts the rods ahead before it clears, and heels a ball back softly and to the side. Retune the levels in the
block marked THE LADDER in `tuning.js`; `react` moves them most.

**Matches end.** With the stall rule off, 2,400 seeded matches between computers (400 for each step of the ladder, and
easy, medium and hard against themselves) all finished; no ball lay still for more than 4 s, and none kept to one line
down the table for more than 18 s. A computer that sees the ball keep to one line for 5 s puts a man in the way,
off-centre, and tries another rod if that fails. It cannot reach a ball the other side only passes between its own men.

**Measured** in node on this Mac: 0.03 to 0.06 ms for a 1/60 s frame. Five matches of 200 s came out the same to the
last bit in node and in macOS's JavaScriptCore.

**Not checked:** any iPad; how it feels under a finger; the link (only that a JSON copy steps like the original); the
computer against a person, so whether a small child beats easy is a guess from the script.

## 12. As built: the game

`play.js` (the runner), `hands.js` (the fingers), `link.js` (two devices), `hud.js`, `sounds.js`, `result.js`.

**Two devices.** Section 7's plan was a plain forward run on the guest. What is built goes one step further: both devices
predict, and both play the last moments again when the other's hands arrive. Time is counted in beats of 1/240 s. The host
keeps the match itself (`link.sure`), which goes only as far as the guest's hands are known, and at most 36 beats (150 ms)
behind; from there to now each device plays on by itself (`link.state`). So each player's own rods answer at once, a kick
is judged by when it was made, and only `sure` makes goals, serves and the end.

| message | from | what |
|---|---|---|
| `s` | host, every 15 ms or slower, 10 a second while held or over | `ep` the match, `q` its number, `st` the whole state at beat `b`, `B` the host's beat now, `k` changes when the beats stood still, `hold` why, `hh` the host's hands since `b`, `ev` numbered events the guest has not confirmed, `e` and `d` an echo for the clock, `gc` the guest has said its result card is up |
| `input` | guest, the same | `p` its page, `h` its hands over the last 24 beats up to `to`, `w` its clock, `a` last event it has, `ok` it can play, `c` the match whose result card it has shown |
| `fbagain` | guest | Play again; said again until a newer match comes. `o` the match was over when it was asked for |
| `cfg` | host | `{ game, W, H, G, gap, fb: { target }, look, cal }` |
| `look`, `sync` | guest | a scene, please; `cfg` and the match again |

- One `s` brings any guest up to date, however late it comes. There is no `state` message.
- The guest's clock comes from the quickest echo of the last few seconds. Corrections to ball and rods slide away in
  about 45 ms; a ball more than 35 cm off is put in place at once.
- The match waits while either device has no picture, is hidden, has said nothing for 700 ms, or the seam is being lined
  up. After a longer wait in mid-play it says "Get ready" for 0.9 s. A new seam counts before the first serve, else from
  the next match.
- About 70 kB/s from the host, messages of 1.2 kB (1.6 at most).

**The end of a match.** A match that is over makes way for the next only when both cards have been up. Until then the
host's Play again is off, with the line "Waiting for the other player"; so it is while the guest is not there. Change game
and the menu work as always. A guest cut off at the last goal gets it, its card and its tickets when it is back. New game
in the 2.3 s before the card brings the card at once; it does not replace the match. A guest whose page is loaded again
prints the card without tickets only if its card had been up: the host says so (`gc`), and the guest keeps the number of
the last match paid (`recRoom.foosball.paid`), for a card that went up while the link was down. A new game asked for in
play is dropped if the match ends by itself first.

**The hands.** Relative: a thumb takes the handle where it lands. On a pad the drawn handle stays under it; on the table
the rod with the longer travel does. A flick is a committed stroke, as fast as the finger was: the men swing back for
12 to 16 ms, then through. Without the backswing a ball at the feet leaves at 2.6 m/s at most.

| finger | ball |
|---|---|
| push 150 to 400 px/s | 0.6 to 1.2 m/s |
| flick 800 | 4.4 (4.1 to 4.8) |
| flick 1000 / 1200 / 1500 | 4.8 / 5.1 / 5.8 |
| flick 2000 and more | 7.0 (6.2 to 7.7) |
| wound up first, then 1000 / 2000 | 5.0 / 7.6 |

The ball is off at most 65 ms after the finger sets out. A flick does nothing to a ball behind the men: a slow pull back
rolls it out, and the words say so after 3.5 s. `tuningMeta`: `padGain`, `pxPerRad`, `flickAt`, `flickPower`,
`backswing`, `settle`. After a new scene, view or menu a thumb still on the glass takes hold again when it moves.
One finger works a handle. A second one gets it by moving 12 px, once the first has not moved 6 px for 0.4 s (a palm, which
wobbles for ever), or for 0.9 s if the first has been moving. Men left up by the last finger come down under a new one that
only rests; one that has pulled back itself keeps them up.

**Kept on the device:** `recRoom.foosball.view`, `.handles`, `.tuning`, `.hint`, `.paid`.

**Sounds: all stand-ins**, until recordings of a real table are picked. Ball on man `hockey/hit-retro`, kick
`hockey/hit-arcade`, wall `hockey/wall`, post `hockey/clack`, goal box `bowling/knock` with a piece of `skee/load`, rod on
its bumper `darts/thud`, serve `skee/load`. The goal and match tunes are code, in Arcade and Cosmic only. Nobody has
listened to them in play.

**Checked in node.** `tools/recroom-foosball-hands-test.mjs` (74 checks) and `tools/recroom-foosball-duo-test.mjs` (55):
whole matches at 0, 5, 40 and 120 ms each way, with 20% and 50% loss, doubles and reordering, end the same on both with
the same score at every goal; late, cut, reloaded and silent guests; a
cut at the last goal, and a reload before and after the card: both paid once.

**Checked in headless Chrome** at 820x1180 and 390x844, thumbs by script: matches to the card in all three scenes, both
views, on pads and on the table; two people on one screen; scene, view and handles changed in play;
`dev/foosball-duo.html` at 40 ms each way with a cut; the real lobby for one and two people and as two paired tabs.
At 40 ms the two screens had the ball 0.04 cm apart half the time, 3.3 cm at the 90th percentile and 14 at the 99th; 12 of
1329 guest frames moved it 3 cm more than it could have rolled, the worst 8.5 cm.

**Not checked:** any iPad or iPhone, a real finger, a real Wi-Fi link, the sounds by ear, landscape.

## 13. As built: the shell

**Registered in**
- `main.js`: `RUNNERS.foosball` and `LAZY.foosball`, loaded on demand like Ping Pong. `cleanChoice` checks `fb`,
  `describeChoice` names it, `startRunner` passes `fb` (a guest takes `cfgMsg.fb`) and `view` (this device's own
  choice, never the host's). `markHandles` runs the in-game menu's Handles row (`play.handles`, `play.setHandles`).
- `lobby.js`: `GAMES`, `SCENES`, `STYLES`, `AGAINST_BOT`, `FB_TARGETS`, `gameName`, the card's words from `name.js`,
  settings `fbTarget` and `fbLevel`, `session.fb` and the room choice's `fb`.
- `index.html`: the ninth card (a man on a rod and a ball), the rows `setup-fbtarget` and `setup-fblevel` (styled
  with Air Hockey's level row in `setup.css` and `style.css`), and the menu row `m-handles`.
- `tickets/payout.js` (`foosball`: 1 a goal, 3 the win, 5 a shutout), which `result.js` uses.
- `tickets/fanfold.js`: a ninth paper, `red`. `menu/looks.js`: its colour.
- `menu/room7.js`: a ninth wall, with `menu/foosball-mini.js` on its table.
- `sw.js`: every file of `games/foosball/`, `menu/foosball-mini.js`, the five pictures, and four files the game
  imports that were not listed (`games/hoops/tuning.js`, `ticketlock.js`, `tickets/fanfold.js`,
  `tickets/payout.js`). The cache name is unchanged.

**Rows and defaults**
- Scene: Arcade (default), Retro, Cosmic. First to: 5 (default), 7, 10. The computer plays: Easy, Medium
  (default), Hard, Impossible.
- View: Above or Behind; Above on two devices, Behind against the computer, no row for two people on one screen.
- Handles (in the game's menu only): Two (default) or One, each device for itself; nothing is sent to the other.
- Tuning: the usual row under More, showing the runner's six sliders.
- Set-up pictures: 400x300 captures of `dev/fb-scene.html`. The three scenes are cropped in on the table and room;
  the two views are both Arcade (Above on your half with the pads, Behind the whole table with them).

**The room.** Nine walls, 40 degrees apart, in the order Ping Pong, Air Hockey, Foosball, Cornhole, Bowling,
Pop-A-Shot, Darts, Skee Ball, Shuffleboard. The margin went from 0.8 to 0.7 m. The closest two tables are
0.33 m apart (Ping Pong and Air Hockey), by a node copy of the placement sums.

**Checked** (2026-12-24, headless Chrome on the real lobby at 820x1180 and 390x844): the room and the miniature;
set-up with its pictures and rows; against the computer and two people on one screen; Scene, View (against the
computer only) and Handles changing the running game; a tuning slider changing the runner's numbers; Change game
back to the room; no console errors or 404s. Smoke 113, tickets 208, minis, recordings 1054 and the Foosball tests.

**Not checked:** any iPad or iPhone, the offline install, the Handles row on two paired devices, landscape.
**Left as it was** by the shell's builder: `icons/share.jpg`, its alt text and the three description metas in
`index.html`. They say nine games since section 14.

## 14. After the review (the lead, 2026-12-24)

- **Tuning on both devices.** Foosball's sliders are each device's own finger feel, saved on that device, so the
  guest's menu has the Tuning row too (`main.js`, the one `show(el.mTune, ...)` line). Checked on two paired
  pages: six sliders on the guest, and a change there leaves the host's numbers alone.
- **The share card says nine.** `dev/share-card.html` has a Foosball strip (`dev/share/foosball.jpg`, Arcade,
  Behind), the tagline is "Nine games for two iPads", `icons/share.jpg` is made again from it, and the
  descriptions, the picture's alt text and `?v=4` in `index.html` follow.
- **Two paired pages over the web link** (headless Chrome, the real lobby, a table code): whole matches to the
  card with the same score on both at every goal; Scene changed from the guest; Handles: One on one device only;
  Play again stays off until both have taken their tickets, then starts one new match on both.
- **A warning for test scripts.** A scripted player must take a rod's place from `rodY(side, i, state.gap)`. One
  that adds half the gap to every rod is 8 cm wrong for the attack rod on two devices: it never kicks a ball
  that lies in front of that rod and shoves it along the rod for ever, and because the ball keeps moving the
  still-ball rule (`tuning.stallTime`) never ends it. That is the script, not the game.
