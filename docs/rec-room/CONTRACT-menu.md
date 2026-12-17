# Rec Room: the games menu's looks (CONTRACT-menu)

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

This is a trial: when the owner picks one, the others go and the kit moves (section 6).

## 1. Files and owners

Everything is in `public/recroom/menu/`.

| File | Owner | What |
| --- | --- | --- |
| `looks.js` | lead | the switch, the full-screen layer, the shared kit, loading a look |
| `room.js` | worker ROOM | look `room` |
| `showroom6.js` | worker SIX | look `showroom6` |
| `showroom.js` | worker SHOW | look `showroom` |
| `../dev/menu-looks.html`, `../dev/menu-looks.js` | lead | a test page: any look with made-up state |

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
  above the switch (the switch is 50 px plus the bottom safe area, and is not the look's concern).
  The look builds all its DOM inside `root` and nowhere else: no elements on `document.body`, no
  ids (use classes: two looks never exist at once, but the lobby's ids do), no listeners left on
  `window` or `document` after `dispose()`.
- **Size** comes from `root` (a `ResizeObserver` on it, or CSS container units / percentages),
  never from `window.innerWidth` or `100vh`: the root is shorter than the window. CSS media
  queries on width are fine. The top, left and right safe areas are the look's to respect
  (`env(safe-area-inset-top)` and so on); the bottom one is the switch's.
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

- Works at 390 × 794 and 820 × 1130 (a phone and an iPad in portrait, less the switch) and is
  acceptable at 1180 × 770 (an iPad on its side). Nothing clipped, no scrolling, every control at
  least 44 px, real `<button>`s, visible focus rings.
- 60 frames a second. Draw only what is moving where the design allows (a stage that is still
  costs nothing).
- Reduced motion: stills, and cuts where there would be glides.
- A drag never counts as a tap (movement over about 8 px is a drag).
- One `aria-live="polite"` line inside the root says what happened (a game came into focus).
- `mount` returns quickly; views may appear over the next frames.
- For checks, the returned object may carry extra read-only members (`focused`, `views`, ...).

## 4. The lead's side

- `looks.js` adds the switch (`#look-switch`, three segments: Room, All six, Showroom) and the
  layer (`#menu-look`) to `document.body`, remembers the look in `localStorage`
  (`recRoom.menuLook.v1`; a saved look that has left the trial counts as the first one), loads
  the kit and the look's module on first need, and when WebGL2 is missing or a module fails to
  load leaves the screen to the lobby's cards and hides the switch (`looks.look` then reads
  `'cards'`).
- `lobby.js` builds `state` in `refresh()`, shows the looks with the games screen, calls
  `release()` when a game starts (the kit's WebGL context is freed for the game), and routes
  `ctx.pick` through the same function as a card's tap.
- `main.js` hides the corner ticket stacks while a full-screen look is up (the looks show the
  count themselves) and passes tonight's count.

### 4.1 As built

- The layer's class is `.look-layer` (its id is `#menu-look`): `.menu-look` is the pause menu's
  own class for its option rows and must not be reused.
- `body.look-switch-on` while the switch is up: the lobby ends above it and the corner ticket
  stacks lift above it. `body.look-layer-on` while a full-screen look is up.
- `looks.release()` runs from `lobby.hide()`: the look is disposed and the kit with it, so a game
  never shares the GPU with the menu. Coming back to the games screen loads the kit again
  (about a second, behind "Setting up ...").
- Showroom keeps its game in focus across `pause()` / `resume()`; the others drop theirs.
- The Room's returned object also carries `focused`, `near` (`{ prev, next }`, the games its side
  labels name), `walls` (seven numbers, 0 standing to 1 dropped; the seventh is the board behind
  the darts) and `cam`.
- On the live page `window.__menu` is the object `createMenuLooks` returned (`look`, `mounted`,
  `active`, `failed`, `minis`, `api`, `setLook(id)`).

## 5. Checking

`dev/menu-looks.html?look=<id>` mounts one look with made-up state.
`&way=one|duo|pass`, `&room=1`, `&status=<text>`, `&tickets=<n>` (or `none`). It logs picks and
backs on the page and exposes `window.__ml = { looks, picked, backs, state, set(patch) }`.

## 6. Known debt (for when one look is chosen)

- The kit is imported from `dev/concepts-2/minis/`. The service worker does not store pages under
  `dev/`, so the 3D looks need the network; offline the menu falls back to the cards. Move the kit
  to `public/recroom/minis/` then.
- Three looks is a trial. Remove the switch and the losing modules then, and decide whether the
  lobby's cards stay as the no-3D fallback.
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
