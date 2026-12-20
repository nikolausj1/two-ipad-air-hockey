# Rec Room: the games menu (CONTRACT-menu)

**Now, since 2026-12-20: one menu.** The trial described below is over. The owner chose the
seven-wall room ("lets remove all game menu options execpt \"new room\" and remove the game menu
segmented controller on the bottom. Its time to commit to the new design"). The games screen is
the Room, `menu/room7.js` (section 8). The switch and the looks `room`, `showroom6` and `showroom`
are gone, with their files. The lobby's cards stay as what a device that cannot draw the room
gets. Sections 2 to 5 are written for the menu as it is now; the rest of this top part and
section 7 are the history.

Written 2026-12-16. The owner wants to try several designs of the "choose a game" screen on a
real device, in the real app, and switch between them. Their words: "I want to see multiple on
device. Add the following to the live site and allow a segmented controller somewhere to switch
between them." The four they picked, from the concept rounds (`public/recroom/dev/concepts-2/`,
`concepts-3/`):

| Look id | Name | Comes from | Launch |
| --- | --- | --- | --- |
| `room` | The Room | `concepts-3/room.html` | Two taps: a tap walks the camera up to the game ("it zooms in on the game, very cool"), a Play button confirms |
| `showroom6` | Showroom, all six | `concepts-3/showroom-all.html` | One tap |
| `showroom` | Showroom | `concepts-2/claude-2.html` | One game in focus with a Play button. Focus changes by the list at the foot or by a swipe left or right on the empty space beside the model; a swipe on the model spins the model |
| `room7` | The Room, seven walls | the owner's layout mock, added 2026-12-20 (section 8). The only one left | As The Room: a tap glides in, Play confirms |

The switch sits at the foot of the games screen (the owner's choice, asked 2026-12-16).

**Round two, 2026-12-16, after the owner tried them on a device.** Two looks left the trial:
the cards ("it's safe to say we won't be doing that one") and Attract Mode. Three remain, and
The Room is what a new visitor gets. The lobby's cards are still in `index.html`: they are what a
device that cannot draw the 3D looks shows, with no switch. Changes the owner asked for:

- The Room: no discs under the games; a quiet round rug in place of the loud one; a wall the
  camera has gone behind drops to a kerb so it never hides the games (so does the board behind
  the darts); with a game in focus the Back button reads "Whole room" and steps out of the game,
  and only from the whole room does it leave the menu; two faint labels at the sides name the
  games next door and step to them.
- Showroom: the "Tonight's game" line and the name under it are gone; the Play button carries
  the game's name and its one line; the rule and the count sit under the button.

This was a trial: the owner picked on 2026-12-20 (the note at the top). The kit has not moved yet
(section 6).

## 1. Files and owners

Everything is in `public/recroom/menu/`.

| File | Owner | What |
| --- | --- | --- |
| `looks.js` | lead | the full-screen layer, the kit, loading the room |
| `room7.js`, `airhockey-mini.js` | worker ROOM7 | the Room (id `room7`) and its air hockey model (section 8) |
| `../dev/menu-looks.html`, `../dev/menu-looks.js` | lead | a test page: the Room with made-up state |

`lobby.js`, `main.js`, `index.html`, `style.css` are the lead's. A look edits only its own file.
The miniatures kit (`dev/concepts-2/minis/**`, `docs/rec-room/CONTRACT-minis.md`) is read-only
for a look. (The lead added one thing to it for The Room's walls: a stage extra that says
`live: true` has its `pose` run on every draw.)
No libraries, no build step, no network requests, no image files.

## 2. A look

```js
// menu/<id>.js
export function mount(root, ctx) { return { update(state), pause(), resume(), dispose() }; }
```

- **`root`** is an empty `<div class="ml-root ml-<id>">`, absolutely placed, filling the screen
  (until 2026-12-20 it ended above the switch).
  The look builds all its DOM inside `root` and nowhere else: no elements on `document.body`, no
  ids (use classes: two looks never exist at once, but the lobby's ids do), no listeners left on
  `window` or `document` after `dispose()`.
- **Size** comes from `root` (a `ResizeObserver` on it, or CSS container units / percentages),
  never from `window.innerWidth` or `100vh`. CSS media queries on width are fine. All four safe
  areas are the look's to respect (`env(safe-area-inset-top)` and so on), the bottom one included
  now that nothing is under the root.
- **CSS** goes in one `<style>` element the look appends to `root` (so it leaves with the look).
  Every selector starts with `.ml-<id>` so nothing leaks into the lobby or another look. No rules
  on `html`, `body`, `:root`, bare element names or `*` outside that prefix.
  The lobby's own stylesheets (`style.css`, `hud.css`) are on the page too, and their bare class
  names apply to a look's elements: `.panel`, `.stamp`, `.tagline`, `.hidden`, `.card`, `.btn`,
  `.seg`, `.note`, `.screen`, `.overlay` and more. Give a look's classes their own prefix (as
  built: The Room's first Play panel was thrown off the screen by the lobby's `.panel`). The
  test page loads both stylesheets so a clash shows there.
- **`ctx`**: `ctx.minis` (the shared kit instance, already loaded with all six models:
  `ctx.minis.view(canvas, opts)`, `ctx.minis.stage(canvas, opts)`; never call `createMinis`,
  `load` or `minis.dispose()` yourself), `ctx.pick(id)` (the player chose this game: the lobby
  does what a tap on its card does today), `ctx.back()` (the Back control), `ctx.reduced()` (the
  system asks for reduced motion).
- **`update(state)`** is called once right after `mount` and again whenever anything changes. It
  must be cheap and may be called often with the same values.
- **`pause()`** when the games screen goes away without the look being dropped (the set-up
  screen is up): stop every animation and timer, draw nothing. **`resume()`** when it is back:
  carry on, and drop any focus or selection (the player comes back to the whole menu).
- **`dispose()`**: dispose every view and stage the look made (`v.dispose()`, `s.dispose()`),
  remove listeners, timers and observers. The lead removes `root`.
- After `ctx.pick(id)` the look does nothing more: no curtain, no message. The lobby either
  starts the game (the look is disposed) or shows the set-up screen (the look is paused).

### 2.1 `state`

```js
state = {
  title: 'One iPad',            // what the cards' heading says: 'Two iPads' | 'One iPad' | 'Pass and play' | 'Table ABCD · pick a game' | 'Pick a game'
  way: 'one',                   // 'duo' | 'one' | 'pass'
  room: false,                  // two linked iPads between games (either may pick)
  status: '',                   // the room's one line about the link ('' when there is nothing to say), e.g. 'The other iPad is choosing'
  message: '',                  // a line from the lobby ('' mostly), e.g. why the last table closed
  backLabel: 'Back',            // 'Back' | 'Leave table'
  tickets: 128,                 // tonight's tickets on this iPad, or null when there is nothing to show
  selected: 'alley',            // the game last chosen on this device (the cards mark it)
  games: [                      // always the six, in page order
    { id: 'shuffleboard', name: 'Shuffleboard', line: 'Slide pucks down the table', accent: '#c9a24a', ok: true, stamp: '' },
    // ok: false = this way of playing does not offer it; stamp says why ('Not pass and play', 'Coming soon')
  ],
};
```

Every look shows: the product name (`REC ROOM` may stay as the designs have it), `state.title`,
`state.status` and `state.message` when not empty, the ticket count when not null, a Back button
reading `state.backLabel` that calls `ctx.back()`, and all six games with `name` and `line` from
`state.games` (never retype the two licensed names).

A game with `ok: false` is still shown, plainly unavailable (dimmed, with its `stamp`), cannot be
focused, selected or picked, and its button is `disabled` with `aria-disabled="true"`.

## 3. The rules every look keeps

- Works at 390 × 844 and 820 × 1180 (a phone and an iPad in portrait) and is acceptable at
  1180 × 820 (an iPad on its side). Nothing clipped, no scrolling, every control at
  least 44 px, real `<button>`s, visible focus rings.
- 60 frames a second. Draw only what is moving where the design allows (a stage that is still
  costs nothing).
- Reduced motion: stills, and cuts where there would be glides.
- A drag never counts as a tap (movement over about 8 px is a drag).
- One `aria-live="polite"` line inside the root says what happened (a game came into focus).
- `mount` returns quickly; views may appear over the next frames.
- For checks, the returned object may carry extra read-only members (`focused`, `views`, ...).

## 4. The lead's side

- `looks.js` adds the layer (`#menu-look`, the whole screen) to `document.body`, loads the kit and
  the room's module on first need, and when WebGL2 is missing or the module fails to load leaves
  the screen to the lobby's cards (`looks.look` then reads `'cards'`). There is no switch, and the
  trial's saved choice (`recRoom.menuLook.v1` in `localStorage`) is cleared when the page loads.
- `lobby.js` builds `state` in `refresh()`, shows the looks with the games screen, calls
  `release()` when a game starts (the kit's WebGL context is freed for the game), and routes
  `ctx.pick` through the same function as a card's tap.
- `main.js` hides the corner ticket stacks while a full-screen look is up (the looks show the
  count themselves) and passes tonight's count.

### 4.1 As built

- The layer's class is `.look-layer` (its id is `#menu-look`): `.menu-look` is the pause menu's
  own class for its option rows and must not be reused.
- `body.look-layer-on` while the room is up. (`body.look-switch-on` went with the switch.)
- `looks.release()` runs from `lobby.hide()`: the look is disposed and the kit with it, so a game
  never shares the GPU with the menu. Coming back to the games screen loads the kit again
  (about a second, behind "Setting up ...").
- The Room drops its focus across `pause()` / `resume()`.
- The Room's returned object also carries read-only extras (section 8).
- On the live page `window.__menu` is the object `createMenuLooks` returned (`look`, `mounted`,
  `active`, `failed`, `minis`, `api`).

## 5. Checking

`dev/menu-looks.html` mounts the Room with made-up state.
`?way=one|duo|pass`, `&room=1`, `&status=<text>`, `&tickets=<n>` (or `none`). It logs picks and
backs on the page and exposes `window.__ml = { looks, picked, backs, state, set(patch) }`.

## 6. Known debt (for when one look is chosen)

- The kit is imported from `dev/concepts-2/minis/`. The service worker does not store pages under
  `dev/`, so the 3D looks need the network; offline the menu falls back to the cards. Move the kit
  to `public/recroom/minis/` then.
- Done 2026-12-20: the switch and the losing modules are removed. The lobby's cards stay as the
  no-3D fallback (the lead's call; the owner was told).
- In The Room a game that cannot be played this way is marked only by its grey label; the model
  itself is not dimmed (the kit has no tint).

## 7. The Room, round of 2026-12-16 (the owner's three asks)

- With a game in focus the Back button reads "Back" (it read "Whole room"); it still steps out to
  the whole room first and leaves the menu second. Its aria-label then stays "Back to the whole room".
- The two neighbour labels sit at the left and right edges, centred between the header line and the
  top of the open panel (`placeTags()`); they step below the focused game's own tag only when that
  tag reaches them at that height.
- A close button (`.rm-close`, an X, 44 px hit area) sits in the upper right of the open panel
  (`.more`) and calls the same `drop()` as Back. It is hidden with the panel.

## 8. The Room, seven walls (`room7`), 2026-12-20

The owner's words: "build it, but can you put the rec room logo on the rug (and make the rug a bit
bigger)". It is the seven-wall room from the owner's layout mock (a dev page that is not in the
repository), brought into `menu/room7.js` with the owner's layout baked in. Its root is
`.ml-room7`; every selector starts with it. It began as a fourth look in the trial and became the
only menu the same day.

- **The room.** Seven walls, a game on each: Air Hockey, Cornhole, Bowling, Pop-A-Shot (at the
  back), Darts, Skee Ball, Shuffleboard, in that order round the ring. Everything else behaves as
  The Room: a tap on a game or its label glides in and its loop plays, Play (or a second tap) calls
  `ctx.pick`, Back steps out of a game first and leaves the menu second, the X in the panel steps out,
  the two neighbour labels skip games that are not available, a drag turns the room (a drag never
  counts as a tap), walls the camera is behind drop to a kerb, reduced motion cuts the glides, and
  one `aria-live` line says what happened. A phone-size screen keeps the mock's closer framing.
- **The layout** (constants `SIZES` and `PLACES` at the top of `room7.js`), from the line the owner
  sent from the mock's layout page: sizes are factors of
  the plan's own size (0.85 of round 2): Air Hockey 1.03, Cornhole 1.15, Bowling 1.03, Pop-A-Shot 1.03,
  Darts 1.03, Skee Ball 1.18, Shuffleboard 1.07. Places are metres from a machine's back to its wall's
  skirting: Air Hockey, Bowling, Pop-A-Shot, Skee Ball and Shuffleboard 0.13, Cornhole 0.36, Darts the
  default 0.30 (the back of its floor board); none is moved along its wall.
- **The rug.** Radius 0.98 m (it was 0.9 in the mock: a bit bigger).
  The Rec Room logo lies in the middle: REC and ROOM over the three stripes, as the header lockup has
  it, the wordmark 64 percent of the rug's width, no tagline, upright from the start view (it turns
  with the room when the room is dragged). Two styles, from `ctx.rug`: the default, a bottle-green
  field with a gold and a cream ring near the edge and a gold pinstripe, the logo in its own cream,
  gold and stripe colours; and `'oat'`, round 2's oatmeal field and moss border with the logo in
  bottle green and a deeper gold (its plain medallion is left out, as its ring cut the wordmark).
  Both have the weave over the logo, so it reads as wool. Each style is painted once per page.
- **The tagline** under the header wordmark is the device's own (`W.tagline` from `start.js`).
- **Air Hockey.** It is not a Rec Room game yet. While `state.games` has no `airhockey` entry the look
  adds its own for itself (the caller's object is not changed): `{ id: 'airhockey', name: 'Air
  Hockey', line: 'Mallets, a puck and a fast table', accent: '#39b7e6', ok: false, stamp: 'Coming
  soon' }`, so it shows greyed with "COMING SOON" under its name, cannot be focused or picked, and its
  button is disabled. A lobby that sends its own `airhockey` entry wins. The model is
  `menu/airhockey-mini.js`.
- **`prepare`.** The room's module may export `async function prepare(kit)`. `looks.js` calls it after
  the module and the kit are both loaded and before `mount`, with the same guard against a newer
  mount; a `prepare` that throws counts as a room that could not load. `room7.js` uses it to register
  and load the air hockey model on the kit, once per kit (the kit's `register` throws away a model it
  has built, so a second call waits on the first). The kit is made again after every game
  (section 4.1), and `prepare` runs again with it.
- **One kit at a time.** `looks.js` now shares a kit that is still loading between two mounts (before,
  a second mount while the first was loading the kit made a second kit), and throws away a kit that
  was still loading when `release()` ran.
- **The foot strip** keeps clear of the home indicator by itself: the root runs to the foot of the
  screen, and the panel's bottom padding takes `env(safe-area-inset-bottom)` (`--foot`).
- **Read-only extras** on the returned object: `booted`, `focused`, `near`, `walls` (eight numbers:
  the seven walls, then the board behind the darts), `cam`, `stage`, `order`, and `check()`, the
  mock's table of every gap on the floor (neighbours, walls, rug, lamps, in metres) and between the
  name tags (px), for comparing with the mock.
- **Checking.** `dev/menu-looks.html`, plus `?rug=oat` for the second rug style (the test page
  hands it to `createMenuLooks({ rug })`, which puts it on `ctx.rug`).
  `window.__ml.looks.api.check()` gives the table of gaps; at the baked-in layout the neighbours
  are 0.338, 0.423, 0.672, 0.909, 0.903, 0.597 and 0.634 m, starting at Air Hockey / Cornhole.

