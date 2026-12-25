# Rec Room, game eight: Ping Pong (contract)

The owner asked for it on 2026-12-24: "Can we add ping pong as a new game?", then "both views", "ping pong
for the name", "Go and build". This file is what the builders work from. Sections 1 to 6 were written before
the build; "As built" sections are added by whoever builds each part.

## 1. What the game is

Table tennis for two, in real time. On two devices laid end to end the table lies across both screens and
the **net is the seam** between them. Each player's finger is their paddle.

- **Modes:** two devices (host and guest); one device against the computer; one device, two people.
- **Match:** first to 11 (7, 11 or 21), win by 2. The serve changes every 2 points, every point from 10-10
  (target minus 1 each).
- **Views** (this device's own choice): **0 Above** (straight down, the two-device view) and
  **1 Behind** (3D, from behind your own end). One device with two people is always Above.
- **Scenes** (one for both devices, the host's): **0 Arcade** (a tournament table in a dark hall under
  hard lights), **1 Retro** (a green table in a wood-panelled 1970s basement), **2 Cosmic** (the neon and
  nebula family of the other games). Both views draw the same scene with the same renderer.
- **Name:** spelled only in `games/tabletennis/name.js`. Everything else says `tabletennis`.
- Tickets, sounds, a result screen, a set-up picture for each scene, an eighth wall in the room.

The owner's standing wishes apply: real-time 3D where it helps, and it has to look real (materials,
lighting, shadows) and run at 60 frames a second on an iPad.

## 2. Files and who owns them

All under `public/recroom/games/tabletennis/` unless a path says otherwise.

| File | Owner | What |
| --- | --- | --- |
| `name.js`, `court.js` | lead | the name; the table's measurements and the axes |
| `sim.js`, `shot.js`, `bot.js`, `tuning.js` | physics builder | ball, rules, the stroke, the computer |
| `tools/recroom-tabletennis-*-test.mjs` (sim, rules, shot, bot) | physics builder | node tests |
| `view.js` and any `view-*.js`, `scene-*.js`, `gl-*.js` | view builder | the renderer, both cameras, three scenes |
| `dev/tt-scene.html`, `dev/tt-scene.js` (under `public/recroom/`) | view builder | a still page for judging the look |
| `play.js`, `link.js`, `hud.js`, `sounds.js`, `result.js` | game builder | the runner, two devices, text, sound |
| `dev/tabletennis.html`, `dev/tabletennis-duo.html` and their `.js` | game builder | the game without the lobby |
| shell files (`main.js`, `lobby.js`, `index.html`, `sw.js`, `menu/`, set-up art) | shell builder | wiring |

Two builders never edit the same file. A builder who needs a change in another's file says so in the
report instead of making it.

## 3. The world (`court.js`)

Metres, seconds, radians. `x` across (0 on the centre line), `y` along (0 at the net; the host's end is
`+y`, the guest's `-y`), `z` up from the playing surface (the floor is `-COURT.H`). `COURT` has the real
measurements and the region a paddle may be in.

## 4. The physics and the rules (`sim.js`, `shot.js`, `bot.js`)

Pure JavaScript, no DOM, deterministic: the same state and inputs give the same result on every device.

```js
createMatch({ target = 11, first = 'host' }) -> state
step(state, dt, input, opts) -> events[]
applyRemote(state, msg) -> events[]        // a 'hit' or 'point' that the other device decided
```

**`state`** is a plain object that survives `JSON.parse(JSON.stringify(state))`:

| Field | Meaning |
| --- | --- |
| `t` | seconds of play since the match began |
| `phase` | `'serve'` (the server holds the ball), `'rally'`, `'point'` (a short pause), `'over'` |
| `score` | `[host, guest]`; `target` |
| `server` | who serves this point |
| `ball` | `{ x, y, z, vx, vy, vz, wx, wy, wz, live }`; spin in rad/s; `live` false while held |
| `last` | who struck it last, or null |
| `need` | who must strike next, or null |
| `bounces` | bounces on `need`'s half since the last strike |
| `paddles` | `{ host: { x, y, z, vx, vy }, guest: {...} }`; `z` is the height to draw it at |
| `point` | `{ to, why }` during `'point'` and `'over'`; `why`: `net`, `long`, `wide`, `own-half`, `miss`, `double` |
| `winner` | at `'over'` |
| `n` | strikes so far in the match (the sequence number); `rally`: strikes this point |

**`input`**: `{ host?: { x, y, vx, vy }, guest?: {...} }`, the newest paddle sample of each side this
device plays (world units; the sim clamps to `COURT`'s reach). A side left out keeps its last sample.

**`opts.local`**: the sides this device decides for: `['host', 'guest']` on one device, one side on two.

- A **strike** is resolved only for a local side.
- **Who judges.** After a strike the receiver (`need`) is the judge of that flight: its device alone
  declares the point, whether the striker faulted (net, long, wide, own half) or the receiver missed.
  A device that is not the judge keeps animating the same flight (bounces and net touches still come out
  as events, for sound and marks) and waits for `applyRemote`.
- Events: `{ k: 'hit', side, n, ball, speed, serve }` (`ball` is the whole ball right after the strike),
  `{ k: 'bounce', half, x, y, speed }`, `{ k: 'net', x, z, speed, over }`, `{ k: 'floor', x, y }`,
  `{ k: 'point', to, why, score, server, n }`, `{ k: 'serve', server }`, `{ k: 'over', winner, score }`.
  A local `'hit'` and a locally judged `'point'` are exactly what the other device needs: the runner sends
  them as they are and the other side hands them to `applyRemote`.
- `applyRemote` with a `'hit'` replaces the ball and the rally bookkeeping; the runner then calls `step`
  with the message's age to catch up. With a `'point'` it sets score, server and phase. A message whose
  `n` is older than the state's is ignored.

**The rules, as played here.**

- A ball can be struck only after it has bounced once on the striker's half (no volleys: before the bounce
  the paddle does not touch it). After a strike it must clear the net and bounce on the other half.
- Striker's faults: into the net and not over, a bounce on the striker's own half (not on a serve), or
  the floor before the other half (`long`, `wide`). Receiver's faults: a second bounce (`double`) or the
  floor after the first (`miss`).
- **Serve:** the ball rests in the server's free hand beside the paddle. A forward stroke (towards the
  net, at least `tuning.serveMin`) serves: one bounce on the server's half, then over. A net touch on a
  serve that still lands is played on (no lets).
- After a point: `'point'` for `tuning.pointPause` seconds, then `'serve'` with the next server.

**The stroke (`shot.js`).** Contact: the ball is strikeable and within `PADDLE_R + BALL_R + tuning.assist`
of the paddle in `x, y` (height is the hand's business: the paddle is drawn at the ball's height). The
paddle's velocity at that moment is the stroke:

- direction of the stroke aims the ball, speed sets pace and depth; a still paddle blocks (a soft return);
- the solver picks a launch that clears the net and lands on the far half for any relaxed stroke; harder
  strokes fly flatter and land deeper, and past a limit they go long; a stroke across the ball adds side
  spin that curves the flight and kicks on the bounce; forward pace adds topspin;
- gravity, air drag, the Magnus force, and a bounce that loses some speed and turns spin into pace.

**The computer (`bot.js`).** `createBot({ side = 'guest', level })` with `level` one of `easy`, `medium`,
`hard`, `impossible`; `bot.update(state, dt) -> { x, y, vx, vy }`, a paddle sample like a person's. It
reads the ball late and moves slowly at `easy`, and is beatable at every level but the last.

**Tests** (node, no browser): flight and bounce numbers against real ones, every rule and every fault,
serve rotation and deuce, the stroke's guarantees over a grid of strokes, determinism (two copies fed the
same events stay identical), the two-device split (a judge and a non-judge exchanging `hit` and `point`
with a delay end with the same score), and each computer level against the next.

## 5. The view (`view.js`)

Hand-written WebGL2, as the other 3D games here (`games/hoops/view.js`, `games/airhockey/scenes/`). No
library. It creates its own canvas over the shell's.

```js
createView(stage, o) -> view
  o: { role: 'solo' | 'host' | 'guest', pov: 'host' | 'guest', view: 0 | 1, look: 0 | 1 | 2, gapPx }
view.resize()                     // the stage changed size
view.draw(state, now)             // the sim's state, read only
view.toWorld(px, py) -> { x, y }  // CSS px in the stage to a point on the paddle plane, or null
view.event(ev)                    // a sim event, for marks, dust, a shaking net
view.setView(i); view.setLook(i); view.destroy(); view.ready
```

- **Above, two devices** (`role` host or guest): this device shows its own half from straight above, with
  its player's end at the bottom and the net at the top edge. The seam is real: `gapPx` CSS px of plastic
  lie between the two screens, so the strip of table under the seam (the net and a few centimetres each
  side) is on neither screen and a ball crossing it is hidden for that long. The table's width fills most
  of the screen's width; the floor behind the end line fills the rest of the height, and that is where the
  finger mostly is.
- **Above, one device** (`role` solo): the whole table, `pov`'s end at the bottom.
- **Behind:** a perspective camera behind and above `pov`'s end; the whole table, the net and the other
  player's paddle are in view.
- Height has to read from above: a true contact shadow under the ball that parts from it as it rises, and
  a touch of perspective so a high ball is bigger.
- Paddles are drawn for both sides (a blade and a handle; red for the host, blue for the guest), at
  `paddles[side].z`, turning with the stroke.
- The score stands in the scene where each player can read it from their end.
- Light: one set of lamps for a scene, soft shadows on the table from ball, paddles and net, materials
  with real roughness and reflection. An idle frame (nothing moving) must cost almost nothing.

`dev/tt-scene.html?scene=arcade|retro|cosmic&view=0|1&role=solo|host|guest&pov=host|guest&ball=x,y,z&host=x,y&guest=x,y&sc=a,b&anim=1`
poses a state without the game, for stills.

## 6. The runner and two devices (`play.js`, `link.js`)

`createPlay(o)` with the options `main.js`'s `startRunner` builds, as `games/hoops/play.js` and
`games/airhockey/play.js` take them. It owns the match, the view, input, sound, text and tickets.

- **Input:** a touch in the player's own area moves that side's paddle (`view.toWorld`); the velocity
  given to the sim is measured over the last few samples. Two people on one device: each half of the
  screen is one player's.
- **Two devices:** each device is `local` for its own side. It sends its own `'hit'` events and the
  `'point'` events it judges. The receiver applies them with `applyRemote` and steps forward by the
  message's age (half the link's round trip, `o.rtt`), so both screens show the ball in the same place
  at the same moment and it crosses the seam cleanly. A device never ends a rally it does not judge.
  A lost message must not leave the match stuck: the judge's `'point'` is repeated until acknowledged,
  and a full state goes from host to guest at each serve.
- **Tickets:** a few for each point won and a bonus for the match, through the booth, as Air Hockey.
- **View and scene** can change in the in-game menu like the other games (`setLook`, `setView`).

## 7. Decisions still open

None from the owner. Builder's choices (camera numbers, colours, sounds, the computer's numbers) are
recorded in the "As built" sections below.

## 8. As built: the shell

**Registered in**
- `main.js`: `RUNNERS.tabletennis`, loaded on demand through `LAZY` / `loadGame` / `prefetchGame` (the loader
  Air Hockey had, now shared by both). `cleanChoice` checks `tt`, `describeChoice` names it, `startRunner`
  passes `tt` (a guest takes `cfgMsg.tt`) and `view` (this device's own choice, never the host's). The
  host's `state` is buffered while the code loads. Every game message passes through unchanged.
- `lobby.js`: `GAMES`, `SCENES`, `STYLES`, `AGAINST_BOT`, `gameName`, the card's words from `name.js`,
  settings `ttTarget` and `ttLevel`, `session.tt` and the room choice's `tt`.
- `index.html`: the eighth card (paddle and ball) and the rows `setup-tttarget`, `setup-ttlevel`
  (styled with Air Hockey's level row in `setup.css` and `style.css`).
- `tickets/payout.js` (`tabletennis`: 1 a point, 3 the win, 5 a shutout), which `result.js` now uses.
- `tickets/fanfold.js`: an eighth paper, `white`.
- `sw.js`: the game's files, `gl/kit.js`, `games/hoops/cosmic.js`, `menu/tabletennis-mini.js` and the five
  pictures. The cache name is unchanged (network first).

**Rows and defaults**
- Scene: Arcade (default), Retro, Cosmic. First to: 7, 11 (default), 21. The computer plays: Easy, Medium
  (default), Hard, Impossible.
- View: Above or Behind; Above on two devices, Behind against the computer, no row for two people on one
  screen. `STYLES` gained two small things for this: `def: { duo, one }` and `pass: false`. Such a default
  is not written back to the settings; only a player's own choice is. One choice then holds for both ways.

**Checked** (headless Chrome on the real lobby, 2026-12-24; node smoke test 111 of 111): against the computer,
rallies by scripted pointer events in all three scenes and both views, changed through the menu; a match to
7, the card and tickets, Change game from the card and from the menu; two people on one screen (Above, no
View row); two tabs paired with `?link=fake`: host and guest rallies with equal scores, the guest's Scene
change, each device's own View, both cards, back to the room, a dropped link and rejoin, the guest leaving.

**Not checked:** real iPads or the iOS app, sound, the offline install, the internet pairing, a guest
rejoining by page reload (the stand-in link is installed too late for that), picking the game by walking
the 3D room.

## 9. As built: the game (2026-12-24)

What differs from sections 4 to 6, or was left open there.

**Physics (`sim.js`, `shot.js`, `bot.js`, `tuning.js`).**
- The API is section 4's. A `hit` event also carries `t` (the sender's `state.t`), `score` and `server`, so a
  hit repairs a lost `point`; `floor` carries `speed`. `state` has bookkeeping fields beyond the table
  (`acc`, `since`, `aim`, `pn` and others): send the whole object. `createBot` takes a `seed`.
- `step` runs at 1/240 s inside whatever `dt` it is given; `state.acc` is the time left over, and the
  runner draws the ball ahead by `velocity * state.acc`.
- **Serve:** a forward stroke of `serveMin` 0.6 m/s or more, at least half as fast forward as sideways,
  from 0.3 s into the phase. Until then the server's paddle is held 1.3 m or more from the net and within
  0.55 m of the centre line. A resting, drifting, twitching or re-placed finger does not serve. Ball speed
  runs from 4.8 m/s (a 0.6 m/s stroke) to 8.7 m/s (4.5 m/s); straight serves go long from about 5 to 6 m/s.
- **Returns:** a still paddle sends the ball back at 5.2 m/s, a 1 m/s stroke at 6.0, 2.2 m/s at 7.4,
  3.8 m/s at 9.3; strokes go long from about 3.9 to 5.5 m/s depending on the ball's height.
- A serve straight over the net without a bounce on the server's half is `own-half`. A ball that crosses
  the net line below the table surface is `net`.
- The solver is bounded and the same on every device: a serve takes 20,174 flight steps at most, a return
  53,740. The tests check steps; time is only printed.
- **Computer:** medium beats easy on 74% of points, hard beats medium on 72%, impossible beats hard on
  every point (600 points a pair, scripted).

**View (`view.js`, `view-*.js`, `scene-*.js`).**
- The cameras never move, so the table and room are ray traced a little each frame inside `draw` (a time
  budget of about 6 ms a frame) and kept; ball, paddles, shadows, net, marks and score are drawn live on
  top. **`draw` must be called every frame**, also in a menu or a pause. Nothing is drawn when nothing changed.
- `createView`'s options also take `floor: 'both' | 'near'` (Above on one device: `near` moves the table up
  so the bottom player has 0.7 m of floor on an iPad and the top end 0.12 m; one near board shows both scores).
- `view.ready` means there is a picture on screen: false before the first one and while the GL context is
  lost, true through a resize, rotation, scene change or view change (the old picture stays, letterboxed,
  until the new one swaps in, and `toWorld`, `toScreen`, `boardRects` and `layout` switch with it).
  `view.failed` is `null`, or a short string once the renderer cannot run here; after that `draw` does
  nothing and never throws.
- Also there: `toScreen(x, y, z)`, `boardRects()`, `setGap(px)`, `settled`, `layout`, `stats`, `invalidate()`,
  `canvas`. `event(ev, now)` uses `bounce` and `net`.
- The court's axes are right-handed, so the host's right is world `-x`. Nothing is mirrored: go through `toWorld`.
- Above on two devices at 820 x 1180 with an 83 px gap: 462 px a metre, the end line at y 592. Each device
  scales to its own width, so an iPad paired with a phone does not line up across the seam.
- In Cosmic from above a neon ring under the ball widens and fades as the ball rises (a shadow hardly
  shows on the dark table).
- The picture is capped at 3.2 megapixels. Textures: about 58 MB (72 in Cosmic) while a picture is made,
  21 (35) once it has settled, by the builder's count of GL calls; the antialiased canvas is extra.
- It uses a half-float target while refining when the device has one and an 8-bit one when it does not.

**Runner (`play.js`, `link.js`, `hud.js`, `sounds.js`, `result.js`).**
- Options and members: section 8. Finger speed becomes stroke speed at 700 CSS px/s a metre a second from
  Above and 480 from Behind on an iPad, up to 25% less on a small screen; above 3 m/s extra speed counts
  60%. The blade sits 34 px ahead of the finger so it stays in sight.
- The first finger keeps a side's paddle; other touches are ignored while it is down, and a waiting one
  takes over after the first lifts only once it has moved 12 px.
- No picture, no play: the cover stays until `view.ready`; `view.failed`, or 20 s without a picture, leaves
  the game with "Ping Pong cannot run on this device."; a picture lost mid-match holds the match.
- A page that was hidden, or a 1.5 s gap between frames mid-rally, holds the match until a touch
  ("Paused / Touch the screen to play on").
- Messages: both ways `ttev` (a `hit` or a `point`), `ttack`, `tthold` (the sender cannot play now, so the
  other waits too), `input` (the fast lane); host to guest `cfg`, `state`, `ttask`; guest to host `tthi`,
  `ttagain`, `look`, `sync`. Hits and points are resent until acknowledged; the host sends the whole state
  at each serve. A match that arrives already over shows its card without paying tickets again.
- A menu pauses a one-device game only. Either player can start the next match.
- **Sounds.** The paddle, the table, the net and the floor are recordings the owner picked on 2026-12-24
  (`sounds/pingpong/`, `sounds/SOURCES.md`), the same in all three scenes. The tunes for a point and a match are
  made by code, and so is a stand-in for each knock, heard only while its file is loading. The net's recording is
  CC BY 4.0: its maker is named in the menu under More, which Ping Pong therefore always shows.

**Room (`menu/room7.js`, `menu/tabletennis-mini.js`).** Eight walls. Ping Pong stands at 0 degrees (the
front wall), side on to it; the other seven keep their order at 45-degree steps with Pop-A-Shot at the back.
Every machine is drawn at 0.8 of its round 2 size (0.85 in the seven-wall room); the owner's sizes relative
to each other, the distances off the walls and the rug are unchanged. The front wall hides the near edge
of the ping pong table on opening.

**Checked (2026-12-24).** Node tests: sim 41, rules 80, shot 37, bot 30, duo 48, all passing; the lobby's
smoke test 111 of 111. Headless Chrome on the Mac: games through the real lobby and on the two-frame page
with 40 ms of delay each way, the same score on both frames at every point; a device with no WebGL2 is sent
back to the games screen with the message. An independent review found no way to put two devices out of
step in 250 randomised matches; what it did find is fixed above. The Mac build of the iOS app (WebKit)
plays all three scenes in both views with no errors (three of the six pairs were run again after the
fixes). There 7 to 9% of frames took longer than 20 ms on a heavily loaded Mac, against 1 in 1,200 in
Chrome on the same Mac; whether that is the load or WebKit was not separated.

**Not checked.** A real iPhone or iPad, by anybody: frame rate, memory, the time to the first picture,
palm and second-finger behaviour, how serving and stroke strength feel, sound. The internet pairing and
the offline install. Nobody has played a point by hand.

## 10. As built: spin on the ball, Cosmic effects and the moving sky (2026-12-24)

The owner asked for the spin to show on the ball ("Add spin blur"), then: "yes and add something fun for cosmic - we are more open to fun and effects there", then for every Cosmic scene: "let's have the nebula, galaxies, and shooting stars animate a bit to make it look more interesting. Enough to notice it. Feel free to push it a bit for effect - we can always dial it down later if we find it distracting." **Arcade and Retro stay strictly real; effects belong to Cosmic.**

**Spin blur (all scenes; `view-live.js`).**
- The ball's markings are averaged round the spin axis: 48 samples on the ball and 8 on each copy of the travel smear, weighted as a bell curve (sigma 0.021 s of turning). Turning follows the match clock.
- The Arcade and Retro ball carries a bold REC ROOM stamp, three thin stripes round it and a soft dot at each pole (Arcade's ink is a darker navy), so a band shows at real size.
- **A liberty:** above about 2.4 turns a second the stripes snap square to the spin axis, and the smeared ink is a little darker than true. A real stamp would smear into a faint grey.
- Topspin reads as upright stripes, side spin as a pole dot with arcs at the edge, a mix as tilted stripes. Six frames in a row at 18 and at 31 turns a second are identical (no flicker).
- Weak: pure side spin shows only the dot; Arcade's stripes barely show at the far end in Behind.

**Cosmic effects (`view-fx.js`, Cosmic only).** A two-tone ball (pink and cyan, a bright seam). A thin trail, hot orange-pink with topspin, a pink and cyan corkscrew with side spin. Sparks on a hit; a flare and a pink ring on a smash (8.5 m/s or more); a ripple and sparks on a bounce; a light along the net tape; an edge pulse in the winner's colour on a point; a star burst and shooting stars on the last point (1.93 s). Reduced motion drops the trail, the sparks and the shooting stars. Weak: the bounce and net effects are subtle, the far edge washes towards white on a point, and in Behind one win star crosses the score.

**The moving sky (`view-sky.js`, `scene-cosmic.js`).**
- `scene-cosmic.js` exports `COSMIC_MOTION` (1 as shipped, 0 still, 2 double). Reduced motion is still.
- The traced picture now leaves the sky out. The sky is live behind it, and what the glass table and floor show of it is live too; mirror reflections are static.
- How it is drawn (reworked 2026-12-24, see "The sky's cost in the app" below): a frame is one pass over the canvas that reads the traced picture and two more pictures, the sky without its stars at half the canvas's size and the stars at full size. Those two are made about 15 times a second, one in each of two frames. A shooting star is drawn in every frame. The brightening after a point is applied in every frame too.
- `pace` in `view-sky.js`: when more than a fifth of 120 frames come late (over 21 ms), the sky is made half as often, down to about 4 times a second; after a calm stretch it goes back up. `stats.skyMs` on the view shows the gap in use (66 as shipped).
- Clouds drift about 15 px a second and breathe over 10 s; the galaxy's arms turn in 50 s and its core in 36 s; a shooting star every 6 s on average (gaps of 2.6 to 9.4 s), a big one every 30 s. On two devices each shooting star stays on one screen, and the clock is `Date.now()`.
- An idle Cosmic screen draws about 30 frames a second (two for each new sky), 60 while a shooting star flies, and none while hidden or with reduced motion. Arcade and Retro still draw nothing when idle.
- Changed with it: from above the galaxy was off screen and has moved; two devices get one each. On two devices the guest's half has little nebula. Stars in Behind are slightly sharper than before.
- `dev/tt-scene.html` takes `spin=wx,wy,wz`, `fx=`, `at=`, `loop=1`, `tail=1`, `sky=<seconds>` and `motion=<number>`.

**Cost (builder, 820 x 1180 at pixel ratio 2, a heavily loaded Mac).** A rally frame averages 2.8 ms from above and 2.4 ms from behind; a frame that redraws the sky costs 4.9 and 4.0 ms, as does an idle frame.

**Checked (2026-12-24, lead).** The five node tests still pass (236 checks). Scripted Cosmic rallies in both views in headless Chrome: 900 frames in 15 s, none over 20 ms, no errors. Three runs of 26 scene and view changes each while a rally ran: no WebGL error, no page error. The builder saw WebGL error 1281 once in a scene-changing run and could not repeat it in four more; the cause is not known. Before the sky was added, the Mac build of the app played all three scenes with the blur and effects with no errors.

**The sky's cost in the app (2026-12-24, lead).** The first version put the whole sky together at full size 30 times a second. Headless Chrome showed no late frame, but in the Mac build of the app (WebKit, as on the iPads) a third to a half of a rally's frames came late (over 20 ms), against 1 to 5% in the build without the moving sky; with the sky frozen it was 17 of 720. The stars were not the cause; the second pass over the whole canvas was. After the rework above, six scripted rallies of 12 s each had 29 to 66 late frames of about 700 (mean 7%), against 2 to 52 (mean 4%) for the build without the moving sky run turn about with them, on a heavily loaded Mac. The look is unchanged but for the galaxy, which is now worked out at half size.

**Not checked.** Any iPhone or iPad: whether the sky holds 60 frames a second there is not known.

