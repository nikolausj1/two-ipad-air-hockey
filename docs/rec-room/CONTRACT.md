# Rec Room M1: interface contract

Scope: milestone M1 of `docs/rec-room/PRD.md`, the unstyled flick-and-spin
prototype, plus M1b, the style review page. This file fixes the names and
shapes that the separately written files share. If something here turns out to
be wrong, tell the lead; do not quietly change a shared name.

Rules for everyone:

- Plain ES modules, no build step, no dependencies. Same code style as
  `public/*.js` (2-space indent, single quotes, semicolons, JSDoc on exports).
- **Do not edit any existing Air Hockey file** (`public/*.js`, `public/index.html`,
  `public/style.css`, `public/sw.js`, `server.js`). Read and copy from them.
- Only touch the files your package lists. Do not commit. Do not start dev
  servers or use a browser; test with `node` only. The lead runs the browser.
- No rules, score, bot, sound or art in M1.

## 1. Frames and units

All positions are in **world pixels**: CSS pixels of the host iPad's screen.

- `cfg = { W, H, G }`: host screen width and height, and the seam gap in px.
  `L = 2 * H + G` is the lane length.
- **Room frame** (fixed to the two iPads): `x ∈ [0, W]`, `y ∈ [0, L]`. Seat 1
  (the guest) sits at the `y = 0` edge and owns `y ∈ [0, H]`. The seam gap is
  `y ∈ [H, H + G]`. Seat 0 (the host) sits at the `y = L` edge and owns
  `y ∈ [H + G, L]`.
- **Lane frame** (painted on the table, turns with it): same size. The shooter
  always stands at `y = L` and shoots toward `y = 0`. "Forward" is `-y`. The
  sim, the flick and the game view work only in the lane frame.
- **Table angle** `a` (radians): `room = C + R(a) * (lane - C)` with
  `C = (W / 2, L / 2)`. `a = 0` when seat 0 shoots, `a = π` when seat 1 shoots
  (then `room = (W - x, L - y)`). A turn change animates `a` forward by π. The
  sim never rotates anything.
- **Screen** (CSS px of this device's canvas, `cw` by `ch`), by view role:
  - `'host'`: `k = cw / W`, `sx = x * k`, `sy = (y - (H + G)) * k`
  - `'guest'`: `k = cw / W`, `sx = (W - x) * k`, `sy = (H - y) * k`
  - `'solo'`: `k = min(cw / W, ch / L)`, whole room centred, no flip
  (x, y here are room coordinates.)
- Speeds are world px per second. Times passed between modules are
  milliseconds on the `performance.now()` clock unless a name ends in `S`.
- Seats and puck owners are `0` or `1`.

## 2. `public/recroom/tuning.js` (package A)

```js
export const TUNING = {
  puckRFrac: 0.06,      // puck radius / W
  gutterFrac: 0.07,     // side gutter width / W
  endFrac: 0.03,        // gap between board end and lane end / H
  nearFoulFrac: 0.42,   // near foul line: this fraction of H from the seam, on the shooter's screen
  farFoulFrac: 0.05,    // far foul line: this fraction of H past the seam, on the far screen
  zone3Frac: 0.18,      // depth of the 3 zone / H
  zone2Frac: 0.18,      // depth of the 2 zone / H
  friction: 900,        // constant deceleration, px/s^2
  drag: 1.8,            // linear drag, 1/s
  restitution: 0.9,     // puck to puck
  stopSpeed: 6,         // below this a puck is at rest, px/s
  maxSpeed: 6000,       // cap on release speed, px/s
  minShotSpeed: 250,    // forward speed below which a release is not a shot, px/s
  flickGain: 1.0,       // multiplies finger velocity
  flickWindowMs: 80,    // how far back the release velocity looks
  spinMs: 1000,         // table spin duration
  shotsPerRound: 8,     // table clears after this many shots; 0 = never
};
export const TUNING_META = [ /* { key, label, min, max, step } for each key worth a slider */ ];
export function sanitizeTuning(obj) -> full tuning object (unknown keys dropped, numbers clamped to META ranges, defaults filled)
export function laneGeometry(cfg, tuning) -> {
  W, H, G, L,
  r,                    // puck radius
  x0, x1, y0, y1,       // the board surface; outside it is gutter. Symmetric about the lane centre.
  nearFoulY,            // H + G + nearFoulFrac * H
  farFoulY,             // H - farFoulFrac * H
  zone3Y, zone2Y,       // lines: 3 zone is y0..zone3Y, 2 zone is zone3Y..zone2Y, 1 zone is zone2Y..farFoulY
  homeX, homeY,         // where the shooter's next puck waits (centre x, a little in from y1)
  holdMinX, holdMaxX, holdMaxY, // limits for the centre of a held puck (inside the board by r)
}
```

The physics defaults were set with the headless test so that a 3000 px/s
release from the near foul line stops about mid scoring area on an 810 x 1080
screen with a 100 px gap, and 5000 px/s goes off the far end. They are
starting points until the flick is tuned on real iPads.

## 3. `public/recroom/games/shuffleboard/sim.js` (package A)

Pure and deterministic: no DOM, no `Math.random`, no `Date`, no trig; only
`+ - * /` and `Math.sqrt`, in a fixed order, so two iPads fed the same shot
from the same state stay identical.

```js
export const DT = 1 / 120;            // fixed step, seconds
export const FALL_S = 0.35;           // how long a puck is shown falling
export const ST = { REST: 0, MOVING: 1, FALLING: 2 };
export function createSim(cfg, tuning) -> sim
```

`sim`:

| Member | Meaning |
|---|---|
| `geo` | `laneGeometry(cfg, tuning)`, replaced by `setConfig` |
| `pucks` | live array of `{ id, owner, x, y, vx, vy, st, fallS }`; read only for callers |
| `tick` | integer count of steps taken |
| `moving` | getter, true while any puck is `MOVING` or `FALLING` |
| `shoot({ owner, x, y, vx, vy })` | adds a `MOVING` puck, returns it. Speed is capped at `maxSpeed`. |
| `step()` | advance by `DT`. Returns an array of events, valid until the next call: `{ type: 'hit', a, b, speed, x, y }`, `{ type: 'off', id, side }` (`'left' 'right' 'far' 'near'`), `{ type: 'stop', id }` |
| `settle()` | call once when `moving` turns false. Removes every puck not fully past the far foul line (keeps a puck only when `y + r <= farFoulY`). Returns `{ removed: [id] }`. |
| `clear()` | remove every puck |
| `getState()` | plain JSON: `{ tick, nextId, pucks: [[id, owner, x, y, vx, vy, st, fallS], ...] }` |
| `setState(s)` | replace everything from `getState()` output |
| `setConfig(cfg, tuning)` | new geometry and tuning; pucks keep their lane positions |

Physics: constant friction plus linear drag along the velocity; equal-mass
circle collisions with `restitution`, overlap pushed out half each; a hit wakes
a resting puck. No rails. A puck whose **centre** leaves the board rectangle
`[x0, x1] x [y0, y1]` becomes `FALLING`: it stops colliding, keeps drifting
while slowing hard, and is deleted after `FALL_S`. Sub-step when a puck would
move more than `r` in one step.

## 4. `public/recroom/turns.js` (package A)

Pure state machine, run by the host and mirrored on the guest.

```js
export const PHASE = { AIM: 'aim', MOVING: 'moving', PAUSE: 'pause', SPIN: 'spin' };
export function createTurns({ shotsPerRound = 8, firstSeat = 0 } = {}) -> turns
```

| Member | Meaning |
|---|---|
| `phase`, `turn`, `shot`, `round` | current phase, shooting seat, shots taken this round, round number from 1 |
| `canShoot(seat)` | `phase === AIM && seat === turn` |
| `onShot()` | AIM -> MOVING, `shot += 1`. Returns false and does nothing in any other phase. |
| `onSettled()` | MOVING -> SPIN, or MOVING -> PAUSE when `shot === shotsPerRound` (and that is not 0). Returns `{ roundOver }`. |
| `onPauseDone()` | PAUSE -> SPIN, `shot = 0`, `round += 1`. The caller clears the table. |
| `onSpinDone()` | SPIN -> AIM, `turn = 1 - turn` |
| `angleFor(seat)` | `seat === 0 ? 0 : Math.PI` |
| `getState()` / `setState(s)` | `{ phase, turn, shot, round, shotsPerRound }` |
| `setShotsPerRound(n)` | |

## 5. `public/recroom/lane.js` (package B)

Pure maths, no DOM except the one method that takes a canvas context.

```js
export function createLane(cfg) -> lane
```

| Member | Meaning |
|---|---|
| `cfg`, `L` | |
| `angle` | current table angle |
| `setAngle(a)` | also cancels a spin |
| `startSpin(from, to, startMs, durMs)` | ease in-out; `to` is normally `from + π` |
| `tickSpin(nowMs)` | updates `angle`; returns true while still spinning. At the end `angle` is `to` reduced to `[0, 2π)` exactly (`0` or `Math.PI`, no drift). A `startMs` in the future holds at `from`. |
| `spinning` | getter |
| `setView(role, cw, ch)` | `'host' 'guest' 'solo'`, canvas size in CSS px |
| `scale` | world px to CSS px for the current view |
| `laneToRoom(x, y, out?)`, `roomToLane(x, y, out?)` | return `{ x, y }` (write into `out` when given) |
| `laneToScreen(x, y, out?)`, `screenToLane(sx, sy, out?)` | through the current angle and view |
| `roomToScreen(x, y, out?)` | |
| `applyLaneTransform(ctx, dpr)` | `ctx.setTransform(...)` so that drawing in lane coordinates lands on the screen |
| `applyRoomTransform(ctx, dpr)` | the same for room coordinates (the lead draws the calibration shape with it) |
| `setConfig(cfg)` | new `W, H, G`; keeps angle and view |

## 6. `public/recroom/flick.js` (package B)

Two exports: the logic (lane coordinates and timestamps in, no DOM) and the
pointer binding.

```js
export function createFlick({ geo, tuning, onHold, onShot, onCancel }) -> flick
export function bindFlickPointer(canvas, lane, flick) -> unbind()
```

`flick`:

| Member | Meaning |
|---|---|
| `enabled` | settable; when false every input is ignored and a hold in progress is cancelled silently |
| `held`, `x`, `y` | whether a puck is in hand, and its centre |
| `down(x, y, tMs)` | grabs the puck if the point is in the approach area (`y >= nearFoulY`, inside the lane). The puck jumps to the finger, clamped to the hold limits. Returns true when grabbed. |
| `move(x, y, tMs)` | puck follows, clamped in x and to `holdMaxY`. If the centre would pass `nearFoulY` it is released there (F3) with the velocity at that moment. |
| `up(tMs)` | release. Velocity = finger movement over the last `flickWindowMs`, times `flickGain`, capped to `maxSpeed`. If the finger was still for the last 60 ms the velocity is zero. Forward speed (`-vy`) below `minShotSpeed` cancels (F4). |
| `cancel()` | drop the hold without a shot |
| `setGeo(geo, tuning)` | |

Callbacks: `onHold(x, y)` on grab and every move; `onShot({ x, y, vx, vy })`
on a valid release (after it `held` is false); `onCancel()` when a release is
too weak or `cancel()` is called.

`bindFlickPointer` uses pointer events with pointer capture, tracks one
pointer, reads `getCoalescedEvents()` when present, uses `event.timeStamp`,
calls `preventDefault`, and converts with `lane.screenToLane` using the
canvas's bounding rect. It must add no delay between the event and the
callback.

## 7. `public/recroom/games/shuffleboard/view.js` (package B)

```js
export function createView({ geo, tuning }) -> view
view.setGeo(geo, tuning)
view.draw(ctx, frame)
```

The caller has already applied `lane.applyLaneTransform`, so `draw` works in
lane coordinates and must not reset the transform. It does not clear the
canvas. `frame`:

```js
{
  pucks,             // sim.pucks
  hand: null | { owner, x, y, held },  // the shooter's puck before release: at home (held false) or under the finger
  turn, phase,       // from turns
  nowMs,
}
```

Draws, flat and unstyled: gutter background over the whole lane rectangle, the
board, near and far foul lines, the two zone lines with large 3 / 2 / 1
numerals, every puck (owner 0 and owner 1 in two colours **and** two markings,
for colour-blind players), falling pucks shrinking and fading by
`fallS / FALL_S`, the hand puck (a soft pulse while waiting at home). Nothing
is drawn inside the seam gap specially: the gap is simply not on any screen.

## 8. `public/recroom/lobby.js`, `index.html`, `style.css` (package C)

```js
export function createLobby({ appId, settingsKey, handlers, onStart }) -> lobby
```

- `appId` is `'rec-room'`. `settingsKey` is `'recRoom.settings.v1'`
  (localStorage, holds `{ gap }` in mm, default 16, range 0 to 60).
- `handlers = { onMessage, onPeer, onState }` are the lead's. The lobby builds
  the transport with `createTransport` from `../transport.js` (`kind: 'p2p'`),
  passes every game message, peer event and state change through to them, and
  also uses peer and state events itself for the waiting screen.
- `onStart(session)` is called once pairing is done (host: when the guest has
  joined; guest: when `join` resolves) or straight away for one iPad.
  `session = { mode: 'host' | 'guest' | 'solo', transport, code, gapMm }`
  (`transport` and `code` are null for solo). The lobby hides itself first.
- `lobby.show(message?)` brings the lobby back (the lead calls it on leave) and
  shows an optional line of text. `lobby.settings` is the live settings object
  and `lobby.saveSettings()` writes it.
- Flow, copied in spirit from Air Hockey's `public/main.js` (host a table, wait
  screen with the four-letter code and a QR code of the join link, join by
  nearby card or typed code, `?join=CODE` in the URL, errors shown inline,
  nearby announce stops once the guest joins): three entries, **Host a table**,
  **Join a table**, **One iPad (pass and play)**.
- No game picker, options, bot, how-to or connection-type choice in M1.

`index.html` carries `<meta name="robots" content="noindex">`, the iPad
viewport and web-app meta tags, no manifest and no service worker yet, loads
`./main.js` as a module, and contains these elements for the lead to wire:

| Element | Purpose |
|---|---|
| `canvas#lane` | full-screen game canvas, `touch-action: none` |
| `div#lobby` | everything the lobby owns |
| `div#banner` | turn text, top centre of the screen, hidden by default |
| `button#btn-menu` | small corner button, hidden by default |
| `div#menu.overlay.hidden` | buttons `#m-resume`, `#m-clear`, `#m-tune`, `#m-gap`, `#m-leave`, and a line `#m-code` |
| `div#tune.panel.hidden` | empty; the lead fills it with sliders. Style `.tune-row` (label, range input, value) and a close button `#tune-close`. |
| `div#calib.hidden` | seam gap bar: `#calib-minus`, `#calib-value`, `#calib-plus`, `#calib-done` |
| `div#toast` | one-line message |

The page must not scroll, zoom, select text or show a callout on long press.
The look is deliberately plain (system font, dark neutral background): the
real style comes after the M1b review.

## 9. Messages (lead, `main.js`)

All carry `t`. The host is the authority.

| Message | Direction | Body |
|---|---|---|
| `sync` | guest -> host | none. Asks for `cfg` and `state` (sent on join, rejoin, and when the guest thinks it is out of step) |
| `cfg` | host -> guest | `{ W, H, G, tuning }` on join, rejoin, gap or tuning change |
| `state` | host -> guest | `{ turns, sim, spin, calib }` full sync on join, rejoin, a rejected shot and a table clear |
| `hold` | shooter -> other | `{ x, y }` or `{ off: 1 }`, at most 30 a second |
| `shot` | shooter -> other | `{ n, x, y, vx, vy }`; a guest shot the host rejects is answered with `state` |
| `settled` | host -> guest | `{ turns, sim, delay }` rest positions after `settle()`, then both spin |
| `calib` | host -> guest | `{ on }` |
| `clear` | guest -> host | none. The guest's Clear table button |
| `bye` | either | none. Sent on Leave. A guest that gets it goes back to its lobby; a host keeps the table open |

Never name a message `hello`, `welcome` or `full`, or start one with `_`: the
transport uses those for its own handshake and does not deliver them.
A `cfg` change (gap, screen size, tuning) is applied only while no puck is
moving, on both devices, so the two sims never run on different numbers.

The shooter's own device starts the puck at once. The other device starts when
`shot` arrives. Both run the same deterministic sim, and the host's `settled`
state replaces the guest's when both have stopped.

## 10. Tests

- `tools/recroom-smoke.mjs` (package A): sim, turns and tuning.
- `tools/recroom-lane-test.mjs` (package B): lane maths and flick logic.

Both run with plain `node`, print one line per check, and exit non-zero on a
failure, in the manner of `tools/sim-smoke.mjs`.

## 11. Style review page (package D)

`docs/ideas/rec-room-style.html`, plus a link added to `docs/ideas/index.html`.
See PRD section 9. Uses `ideas.css` and `feedback.js` as the other review
pages do.

---

# Rec Room M2: shuffleboard rules

Scope: PRD 8.3 G1 to G9 (table, pucks, order, physics, short pucks, scoring,
round summary, hammer, match) with a plain scoreboard. No bot (M4), no sound
or real styling (M3). Sections 1 to 11 above still hold except where this part
says otherwise. Seats and puck owners are the same numbers: seat 0's pucks are
owner 0.

## 12. Changes to M1 files

- `tuning.js`: `shotsPerRound` is removed (the rules fix four pucks each).
  New key `summaryMs: 3500` (how long the round summary shows; slider range
  1000 to 8000, step 100).
- `turns.js` no longer counts shots or rounds and no longer decides when a
  round ends. New shape:

```js
export const PHASE = { AIM: 'aim', MOVING: 'moving', PAUSE: 'pause', SPIN: 'spin', OVER: 'over' };
export function createTurns({ firstSeat = 0 } = {}) -> turns
```

| Member | Meaning |
|---|---|
| `phase`, `turn`, `next` | phase, the seat the table faces, and the seat it will face after the current spin |
| `canShoot(seat)` | `phase === AIM && seat === turn` |
| `onShot()` | AIM -> MOVING. False and no change in any other phase. |
| `onSettled({ roundOver })` | MOVING -> PAUSE when `roundOver`, else MOVING -> SPIN with `next = 1 - turn`. Returns false in any other phase. |
| `onPauseDone({ nextSeat, over })` | PAUSE -> OVER when `over`. Otherwise PAUSE -> SPIN with `next = nextSeat` when `nextSeat !== turn`, or PAUSE -> AIM when it is the same seat (no spin needed). |
| `onSpinDone()` | SPIN -> AIM, `turn = next` |
| `restart({ nextSeat })` | from any phase: -> SPIN with `next = nextSeat` when it differs from `turn`, else -> AIM |
| `angleFor(seat)` | unchanged |
| `getState()` / `setState(s)` | `{ phase, turn, next }` |

## 13. `public/recroom/games/shuffleboard/rules.js` (package A)

Pure, no DOM, no randomness. "Deeper" means a smaller `y` (nearer the far
edge `y0`). `geo` is `laneGeometry(...)`; a puck is `{ id, owner, x, y }` with
radius `geo.r`.

```js
export const PUCKS_EACH = 4;
export const TARGETS = [11, 15, 21];
export const DEFAULT_TARGET = 15;

export function puckValue(geo, puck) -> 0 | 1 | 2 | 3 | 4
export function scoreRound(geo, pucks, rule = 'difference') -> result
export function createMatch({ target = 15, firstSeat = 0, rule = 'difference' } = {}) -> match
```

`puckValue` (G6): a puck counts for a zone only when it is **fully past** that
zone's line, and touching a line scores the lower value.

| Condition, checked in this order | Value |
|---|---|
| not fully past the far foul line (`y + r > farFoulY`) | 0 |
| overhanging the far edge (`y - r < y0`; its centre is still on the board or the sim would have dropped it) | 4 |
| fully inside the 3 zone (`y + r < zone3Y`) | 3 |
| fully past the 2 line (`y + r < zone2Y`) | 2 |
| otherwise | 1 |

`scoreRound(geo, pucks, 'table')` (G6, Table rules): only the player with the deepest puck scores, and they
score each of their pucks that lies deeper than the other player's deepest
puck. Pucks with value 0 are ignored throughout. Falling pucks (`st` set to
falling) are ignored. With rule `'difference'` (the default) every puck worth something counts for its
owner and the side with the larger sum scores the difference; see section 43.

```js
result = {
  winner: 0 | 1 | null,       // null when the table is empty or the two deepest pucks are level (Table rules) or the totals are equal (Difference)
  rule: 'difference' | 'table',   // the rule that made it (section 43)
  totals: [number, number],   // see section 43
  points: number,             // 0 when winner is null
  counted: [{ id, value, owner }],   // the winner's pucks that scored, deepest first
  cutY: number | null,        // Table rules only, null under Difference: y of the other player's deepest puck (the line the winner's pucks had to beat), null if they have none
}
```

Two deepest pucks are "level" when their `y` differ by less than 0.5 px; then
nobody scores.

`match`:

| Member | Meaning |
|---|---|
| `target`, `scores` (`[a, b]`), `round` (from 1), `first` (seat that shoots first this round), `left` (`[a, b]` pucks not yet shot), `over`, `winner` (`null` until over), `last` (the last round's `result`, or null), `rule` (`'difference'` \| `'table'`) | state |
| `hammer` | getter: `1 - first`, the seat with the last shot of this round |
| `nextSeat()` | the seat due to shoot: `first` when an even number of shots has been taken this round, else `1 - first` |
| `canShoot(seat)` | not over, `left[seat] > 0`, and `seat === nextSeat()` |
| `onShot(seat)` | takes one puck from `left[seat]`. False and no change when `canShoot(seat)` is false. |
| `roundDone` | getter: both `left` are 0 |
| `endRound(result)` | adds `result.points` to the winner's score, stores `last`, sets `over` and `winner` when a score has reached `target`. Returns `{ over, nextFirst }` where `nextFirst` is the round winner, or the current `first` when nobody scored (G8). Does not start the next round. |
| `nextRound(nextFirst)` | `round += 1`, `first = nextFirst`, `left = [4, 4]`. No effect when over. |
| `reset({ firstSeat, target, rule })` | a new match; omitted fields keep their current values |
| `getState()` / `setState(s)` | plain JSON of every state field above |

`tools/recroom-smoke.mjs` gains checks for all of this, including the PRD's
"worked examples": each zone boundary one pixel either side, a puck touching a
line, a hanger, one player with all the deep pucks, interleaved pucks (only
those deeper than the opponent's deepest count), an empty table, only one
player on the table, level deepest pucks, a full eight-shot round driven
through `match` and `turns` together, hammer after a win, hammer after a
scoreless round, and a match that ends exactly on and past the target.

## 14. `view.js` and `theme.js` (package B)

`public/recroom/games/shuffleboard/theme.js` exports the puck look so the
view and the scoreboard agree:

```js
export const PUCK = [
  { fill: '#f2b134', mark: 'ring',  name: 'amber' },
  { fill: '#4cc3f0', mark: 'cross', name: 'blue' },
];
export const INK = '#10141a';
```

`view.draw(ctx, frame)` gets three more optional fields:

```js
{
  upright,   // radians. Rotating text by this in the lane frame makes it read upright on this screen. Default 0.
  summary: null | { counted: [{ id, value, owner }], winner, cutY, rule, totals },   // set while the round summary shows
  ghosts: [{ owner, x, y, ageMs }],   // pucks removed at settle (short of the foul line); fade and shrink over GHOST_MS
}
export const GHOST_MS = 500;
```

While `summary` is set: counted pucks get a bright ring and their value drawn
on a label beside or above them (upright by `upright`, large enough to read at
arm's length); every other puck is dimmed; when `cutY` is not null a dashed
line is drawn across the board at `cutY` (the depth the winner had to beat; under Difference both sides'
pucks are counted and labelled, and there is no line).
A puck worth 4 gets its label the same way. The zone numerals stay painted on
the table as now.

## 15. `hud.js`, `index.html`, `style.css`, `lobby.js` (package C)

```js
export function createHud() -> hud
hud.update(model)    // call every frame; must be cheap when nothing changed
hud.hide()           // back in the lobby
hud.onAgain = fn     // "Play again" was pressed
```

```js
model = {
  mode: 'duo' | 'solo',
  seat,                 // this device's seat (duo). Ignored in solo.
  scores: [a, b], left: [a, b], pucksEach: 4,
  round, target,
  turn,                 // seat whose shot it is
  hammer,               // seat with the last shot this round
  message,              // one short line: whose turn, "Table turning", and so on
  flip,                 // solo only: turn the message to face the player at the top edge
  summary: null | { winner: 0 | 1 | null, points },   // while the round summary shows
  over: null | { winner },                             // match finished
  laneRect: { x, y, w, h },   // where the lane is on this screen, CSS px (solo: the centred strip; duo: the whole screen)
}
```

Layout:

- **duo** (each iPad shows its own): one bar across the top edge, at most
  52 px tall plus the top safe area, leaving the top-right 60 px for
  `#btn-menu`. Left block: this device's player ("You"), score, four puck
  dots. Centre: `message`. Right block: the other player ("Them"), score,
  dots. The bar sits over the strip of table next to the seam where no puck
  can rest, so it must not grow taller.
- **solo** (one iPad, a player at each end): the lane is a strip down the
  centre (`laneRect`), with free margins left and right. One card in the
  left margin near the bottom, upright, for Player 1; one card in the right
  margin near the top, rotated 180 degrees, for Player 2. Each card shows both
  scores with that card's own player first. `message` stays a pill at the top
  centre, rotated when `flip`. If a margin is narrower than 110 px, shrink
  the cards rather than cover the lane.
- Puck dots use `PUCK[seat]` from `theme.js` (colour and marking); a used puck
  is an outline. The player with the hammer gets a small "last shot" tag.
  Round and target ("Round 3 · first to 15") are shown once, small.
- `summary`: a large line over the middle of the screen for the length of the
  pause: "+2 You", "+3 Player 2", or "No score" when `winner` is null. In solo
  it is drawn twice, once each way up.
- `over`: a centred card: who won, the final score, and a **Play again**
  button that calls `hud.onAgain`. In solo the text is neutral ("Player 1
  wins").
- `#banner` now belongs to the HUD (the lead's `main.js` stops touching it).

`lobby.js`: a three-way choice **First to 11 / 15 / 21** on the first lobby
screen (and, for shuffleboard, **Scoring: Difference / Table rules**: `settings.scoring`, `session.scoring`), saved as `settings.target` (default 15, only those three values) and
passed on as `session.target`. `#m-clear` is relabelled **Restart match**.
`#m-tune` and `#m-gap` stay.

## 16. Messages (lead)

`state` and `settled` also carry `match` (`match.getState()`) and `summary`
(the `scoreRound` result while the round summary shows, else null); `match` carries `rule`. `clear`
is replaced by `again` (either device -> host: start a new match; the host
picks the first seat at random).

## 17. M2 as built (integration notes)

Decisions made while wiring M2 together. Where these differ from sections
12 to 16, this section wins.

- `puckValue` returns 0 for a puck with `st === ST.FALLING`, as well as
  `scoreRound` ignoring falling pucks.
- `scoreRound` returns `cutY: null` when the two deepest pucks are level
  (nobody scores) and when only one player has a puck on the table (Table rules).
- `match.endRound` sets `match.winner` to the seat with the higher score once
  either score reaches the target. `match.reset({firstSeat, target})` keeps
  any field that is not passed.
- `turns.onSettled()` and `turns.onPauseDone()` default their argument; a
  missing `nextSeat` means the seat the table already faces.
- `main.js` owns the order of calls on a shot: `turns.onShot()` then
  `match.onShot(seat)`, both guarded by
  `canShoot(seat) = turns.canShoot(seat) && match.canShoot(seat)`.
- Value labels (`view.js`): a label that would hang off either end of the
  board is drawn on the other side of its puck. In pass and play the labels
  follow the table, so they read upright for the player who shot last.
- Round summary line (`hud.js`, `style.css`): on two iPads it sits just under
  the bar. In pass and play both copies sit in the shooter's half, which has
  no pucks; `#hud` gets class `flip` when the table faces Player 2 so the
  pair moves to the top half.
- Lobby: the chosen match length is outlined, so it does not look like the
  primary **Host a table** button.
- The guest's own "First to" choice is ignored: the host's target arrives in
  `state`.
- Match epoch (added after QA): the host counts matches on a table in
  `epoch` (0 at the start, +1 on every restart). `state` and `settled` carry
  `epoch`; the guest echoes it as `e` on `shot` and `again`. The host ignores
  a guest `shot` or `again` whose `e` is not the current epoch, so a flick
  that crossed a restart, or a second **Play again** press, does nothing.
- A host `shot` that reaches the guest while it is still waiting to adopt
  the last `settled` makes the guest adopt it at once and then take the shot.
- A size, gap or tuning change is held back during the round summary as well
  as while pucks move.
- At match over the table is not cleared: the last round's pucks stay in
  view behind the result card until a new match starts.
- Not changed: a puck exactly touching the far foul line stays on and scores
  1 (`sim.settle` and `puckValue` agree on this).

## 18. `public/recroom/table.js` (lead, added before M3)

Everything that decides the game moved out of `main.js` into `table.js`,
which has no DOM and runs under plain node (`tools/recroom-table-test.mjs`).
`main.js` keeps the screen: canvas, lobby, menus, HUD model, sound.

```js
createTable({ mode, cfg, tuning, target, rule, view: { w, h }, send, rtt, peerPresent,
              random, now, botSeat, ghostMs, on }) -> table
table.sim / turns / match / lane          // the parts
table.cfg / tuning / epoch / summary / ghosts / hand / spinning / calibOn / lastTick / rule
table.localSeat()        // the seat this device's finger may shoot for now, or -1
table.canShoot(seat)
table.tick(now)
table.fire(shot, seat?)  // seat is passed only for the bot (solo)
table.hold(x, y) / table.holdOff()
table.again({ target }?) // new match; target only on the host or one iPad
table.onMessage(msg) / onPeer(ev) / sync() / resync() / applyState(msg)
table.requestCfg(cfg, tuning)   // host or one iPad: applied and sent once nothing moves
table.setView(w, h) / setCalib(on)
table.setRule(v)         // true when this device changed the rule or sent the ask (guest asks, host applies; section 43)
```

Events through `on(type, data)`:

| type | data | when |
|---|---|---|
| `cfg` | none | geometry or tuning changed |
| `cancelInput` | none | the finger must let go (state replaced, restart, calibration) |
| `notice` | `{ text }` | one line for the player |
| `shot` | `{ seat, local, speed }` | a puck was released, here (`local`) or on the other device |
| `hit` | `{ speed, x, y, a, b }` | puck to puck, `speed` is the closing speed in px/s |
| `off` | `{ id, side }` | a puck left the table |
| `short` | `{ count }` | pucks taken off at settle (short of the far foul line) |
| `spin` | `{ durMs, delayMs }` | the table starts to turn |
| `turn` | `{ seat }` | the spin ended, `seat` is up |
| `round` | `{ summary }` | the round summary begins |
| `over` | `{ winner }` | the match is over |
| `restart` | none | a new match began |
| `calib` | `{ on }` | guest: the host opened or closed seam calibration |
| `rule` | `{ rule, local }` | the scoring rule changed |

## 19. M3: style tokens (every package)

Direction A, "Walnut Bar": dark walnut, green felt, brass, chalk on slate,
serif type, warm lamp light. It must not look like Air Hockey (no neon, no
glow, no system sans headings). Justin's note: **the wood and the pucks must
look realistic.** Everything is drawn in code: no image files, no web fonts.

| token | value | use |
|---|---|---|
| `--walnut-dark` | `#2b1810` | page background, cabinet |
| `--walnut` | `#6b3f24` | lane, panels |
| `--walnut-light` | `#8a5a34` | panel edges, highlights |
| `--felt` | `#1f5a3a` | gutters, primary surfaces |
| `--felt-dark` | `#143b27` | felt shadow |
| `--brass` | `#c9a24a` | primary buttons, fittings, accents |
| `--brass-light` | `#e6c877` | brass highlight |
| `--brass-dark` | `#8a6a26` | brass shadow, borders |
| `--slate` | `#1d2a26` | scoreboard, cards |
| `--slate-light` | `#2c3d37` | slate highlight |
| `--chalk` | `#f1efe6` | scoreboard text |
| `--cream` | `#f3e6c8` | body text on wood |
| `--dim` | `#b9a98a` | secondary text |
| `--ink` | `#1a0f08` | text on brass, outlines |
| `--ivory` | `#f1e6c8` | puck, seat 0 |
| `--crimson` | `#b32d24` | puck, seat 1 |
| `--err` | `#ff9a8a` | errors |
| `--serif` | `"Hoefler Text", Baskerville, "Baskerville Old Face", Georgia, serif` | everything in the shell |
| `--chalk-font` | `Chalkduster, "Marker Felt", "Bradley Hand", cursive` | scoreboard only |

`style.css` defines these on `:root` (plus the existing `--safe-*`).
`hud.css` uses them and must not redefine them. `theme.js` exports the same
hex values for the canvas.

Shared classes, defined in `style.css`, used by `hud.js` too: `.hidden`,
`.btn`, `.btn.primary` (brass), `.btn.quiet` (text only), `.seg` (a row of
equal `.btn`s) with `.selected` on the chosen one (outlined in brass, so it
never looks like a primary button), `.overlay` + `.card`.

Stacking: canvas 0, `#hud` 4 (its match-over card 5), `#btn-menu` 6,
`#lobby` 10, `#calib` 15, `#menu` / `#options` / `#confirm` 20, `#tune` 25,
`#toast` 40. Minimum touch target 48 px. iPad portrait is the target
(820 x 1180 CSS px); nothing may need scrolling there except the join list
and the tuning panel.

## 20. M3: `view.js`, `theme.js`, `dev/art.html` (package V)

```js
// theme.js
export const PALETTE = { walnutDark, walnut, walnutLight, felt, feltDark, brass, brassLight, brassDark,
                         slate, slateLight, chalk, cream, ivory, crimson, ink };   // the hex values of section 19
export const PUCK = [
  { fill: '#f1e6c8', mark: 'ring',  name: 'ivory' },
  { fill: '#b32d24', mark: 'cross', name: 'crimson' },
];
export const INK = '#1a0f08';
export const FONT = { serif: '"Hoefler Text", Baskerville, "Baskerville Old Face", Georgia, serif',
                      chalk: 'Chalkduster, "Marker Felt", "Bradley Hand", cursive' };

// view.js: the existing API is unchanged
export const GHOST_MS = 500;
export function createView({ geo, tuning }) -> view
view.setGeo(geo, tuning)
view.draw(ctx, frame)                 // lane transform already applied; frame as in sections 7 and 14,
                                      // plus frame.upright2 (see below)
// new
view.drawBackdrop(ctx, wPx, hPx)      // identity transform, device pixels: the dark room behind the table
view.drawSeamTarget(ctx, cfg)         // room transform already applied: the ring and cross of seam calibration
```

`frame.upright2` (number or undefined): when set (one iPad, two players) each
counted puck gets a second value label turned by `upright2`; the two labels
then sit to the left and right of the puck (each reader's right) instead of
above it. This already works in the M2 view and must keep working.

What it draws, in lane coordinates (`geo` from `laneGeometry`): the board
`x0..x1, y0..y1`, the gutters between the board and the lane rectangle
`0..W, 0..L`, a cabinet rail outside the lane rectangle (seen on one iPad and
while the table turns), zone lines at `zone3Y` and `zone2Y`, numerals 3 / 2 /
1, the far foul line `farFoulY`, the near foul line `nearFoulY`.

Rules:
- The static table (rail, felt, board, grain, finish, lines, numerals) is
  rendered once into an offscreen canvas and blitted each frame. Rebuild only
  when `geo` or the pixel scale changes. Read the pixel scale from
  `ctx.getTransform()`; cap the offscreen at about 6 million pixels.
- Pucks are pre-rendered sprites (one per seat) at the same pixel scale.
- `draw` runs at 60 fps on an iPad with nine pucks: no per-frame gradients
  over large areas, no `filter`, no `shadowBlur` in the per-frame path
  (bake shadows into sprites).
- Markings stay: seat 0 a ring, seat 1 a cross, readable at arm's length and
  without colour.
- `dev/art.html` (+ `dev/art.js` if wanted): a page with no pairing that
  shows the view at the two real scales (two iPads: lane width = 820 px
  canvas; one iPad: the whole lane fitted into 820 x 1180) with sample pucks,
  a held puck, a falling puck, a ghost, and a toggle for the round summary.
  `noindex`. It imports the real `view.js`, `tuning.js`, `sim.js`.

## 21. M3: `index.html`, `style.css`, `lobby.js` (package S)

```js
createLobby({ appId, settingsKey, handlers, onStart, onSettings, features: { bot } }) -> lobby
lobby.show(message?)      // back to the first screen
lobby.settings            // { gap, target, scoring, sound, level, calibrated }
lobby.saveSettings()
lobby.refresh()           // re-draw the lobby's controls from lobby.settings
onStart(session)          // { mode: 'host'|'guest'|'solo', transport, code, gapMm, target,
                          //   game: 'shuffleboard', bot: null|'easy'|'medium'|'hard' }
onSettings(settings)      // after the lobby changed and saved a setting
```

Settings (key `recRoom.settings.v1`, sanitised on load): `gap` mm 0..60
(16), `target` 11 | 15 | 21 (15), `sound` boolean (true), `level` 'easy' |
'medium' | 'hard' ('medium'), `calibrated` boolean (false), `scoring` 'difference' | 'table' ('difference').

Lobby flow (two iPads now pair first: see section 30):
1. **Home**: the Rec Room sign, the game picker (four cards: Shuffleboard,
   selectable and selected; Darts, Bowling, Alley Roll marked "Coming soon"
   and not startable), then three ways to play: **Two iPads**, **Pass and
   play**, **Play the computer** (the last only when `features.bot`), and a
   **Sound** toggle.
2. **Setup** for the chosen way: **First to 11 / 15 / 21** (and, for shuffleboard, **Scoring: Difference / Table rules**: `settings.scoring`, `session.scoring`); for the
   computer also **Easy / Medium / Hard**; then **Host a table** and **Join
   a table** (two iPads) or **Start** (one iPad); **Back**.
3. **Join** and **Wait** as in M1 (nearby list, 4-letter code, QR, link).

Guest rejoin after a reload: when a join succeeds the lobby stores the code
in `sessionStorage['recRoom.rejoin.v1']`; on load, with no `?join=` in the
address, a stored code is joined at once ("Rejoining table ABCD"); the key
is cleared by `lobby.show()` (the player left, or the table closed) and when
that join fails.

DOM ids `main.js` uses (keep these exactly): `lane`, `btn-menu`, `lobby`,
`menu`, `m-code`, `m-resume`, `m-clear`, `m-sound`, `m-tune`, `m-gap`,
`m-leave`, `tune`, `calib`, `calib-text`, `calib-minus`, `calib-value`,
`calib-plus`, `calib-done`, `toast`, and new:

- `#confirm.overlay` > `.card` with `#confirm-text`, `#confirm-yes` (primary), `#confirm-no`.
- `#options.overlay` > `.card` with a title, `#opt-target.seg` (three
  `button[data-target]`), `#opt-level-row` (hidden by `main.js` unless a bot
  is playing) holding `#opt-level.seg` (three `button[data-level]`),
  `#opt-start` (primary, "Start match"), `#opt-cancel`.

`#banner` is removed from `index.html` (the HUD makes its own).
`index.html` links `style.css` then `hud.css`. `#menu` order: table code,
Resume, Restart match, Sound, Tuning, Seam gap, Leave table. `main.js` sets
the text of `#m-sound` ("Sound: on" / "Sound: off") and of `#m-code`.

## 22. M3: `hud.js`, `hud.css` (package H)

```js
createHud() -> hud
hud.update(model)      // every frame; writes the DOM only when a value changed
hud.hide()
hud.onAgain / hud.onOptions / hud.onLeave     // the three buttons of the match-over card

model = {
  mode: 'duo' | 'solo',
  twoSided,             // solo only: true = a player at each end (pass and play); false = one player at the bottom (bot)
  seat,                 // duo: this device's seat, shown on the left
  labels: [s0, s1],     // the name of each seat, already worded for this screen ("You", "Them", "Player 1", "Computer")
  scores: [a, b], left: [a, b], pucksEach, round, target,
  turn,                 // the seat that is up (or will be after the spin): its row is marked
  hammer,               // the seat with the last shot this round
  message,              // one short line
  flip,                 // solo, twoSided: the shooter sits at the top edge
  summaryText,          // '' or the round summary line ("+3 You", "No score"; Difference: "You 3, Them 2: +1 You", "2 each: no score")
  over: null | { title, score, canOptions, note },   // match-over card
  laneRect: { x, y, w, h },
}
```

The HUD is a chalk scoreboard: slate (`--slate`) with a thin walnut and brass
frame, text in `--chalk-font` and `--chalk`. All layout rules of section 15
still hold (duo bar at most 52 px tall plus the safe area with 60 px free at
the right; solo cards in the side margins, shrinking under 110 px), with
these changes:

- `hud.css` holds every HUD rule (they leave `style.css`).
- The message pill of one iPad is made by `hud.js` itself (`.hud-banner`),
  at 56% of the screen height, or 44% and turned 180 degrees when `flip`:
  the strip between the foul lines, where no puck rests or waits.
- `twoSided === false`: only the bottom-left card, and one summary line.
- Summary line positions stay: duo just under the bar; solo in the
  shooter's half (80% and 64% turned, or 36% and 20% turned when `flip`).
- Match-over card: `over.title`, `over.score`, **Play again** (primary),
  **Change options** (only when `over.canOptions`), **Leave table** (quiet),
  and `over.note` as a small line when not empty.
- The row of the seat that is up gets a clear mark that does not rely on
  colour alone.

## 23. M3: `audio.js` (package A)

Web Audio only, synthesised, no files. Warm and woody, not Air Hockey's
electronic sounds. Nothing ever throws; everything is a no-op until
`unlock()` has run inside a user gesture and while sound is off.

```js
createAudio() -> audio
audio.unlock()
audio.setEnabled(on) / audio.enabled
audio.shot(level)        // 0..1: a puck leaves the hand
audio.slide(level)       // 0..1, called every frame: the continuous hiss of a sliding puck; 0 fades it out
audio.knock(level)       // 0..1: puck against puck
audio.fall()             // a puck drops off the table
audio.short()            // a puck is taken off (it stopped short)
audio.spin(durMs, delayMs)   // the table turns
audio.score(points)      // round scored: 0 = nobody
audio.win() / audio.lose()
audio.tap()              // a button
```

## 24. M4: `games/shuffleboard/bot.js` (package B)

Pure, no DOM, deterministic for a given `random`.

```js
export const LEVELS = ['easy', 'medium', 'hard'];
export function chooseShot({ cfg, tuning, pucks, seat, match, level, random }) -> { x, y, vx, vy, plan }
//   cfg     { W, H, G }
//   pucks   sim.getState().pucks (resting pucks, lane frame)
//   match   match.getState(): scores, left, first, target
//   plan    a short word for tests and debugging: 'draw', 'knock', 'guard', ...
```

The shot starts from `y = geo.homeY`, `x` within `holdMinX..holdMaxX`, with
`vy < 0`, forward speed above `tuning.minShotSpeed` and total speed at most
`tuning.maxSpeed`. The bot works distances out from `tuning` (by running the
real sim), never from fixed numbers, so retuning friction does not break it.
G10: Easy is beatable by a child; Hard aims for knock-offs and for the 3
zone and uses the last shot sensibly.

## 25. M3 as built (integration notes)

What differs from sections 19 to 23, or was decided while wiring.

- **First puck.** `createTable` calls `homeHand()` itself, so the first puck
  waits at home before any event fires.
- **Score numerals.** `.hud-score` and `.hud-over-score` use Marker Felt (then
  Bradley Hand, then `--chalk-font`). Chalkduster's 0 fills in and reads as a
  puck. `html, body, button` set `font-variant-numeric: lining-nums`.
- **Value labels.** `view.js` places each round-summary label in the clearest
  of eight spots around its puck (`placeLabel`), so labels of pucks that sit
  together do not overlap.
- **View memory.** `view.dispose()` shrinks the cached canvases to nothing.
  `main.js` calls it before replacing a view and in `stop()`. `ensure()` and
  `drawBackdrop()` release the old bitmap before baking a new one.
- **Audio unlock.** `main.js` and `dev/audio.html` call `audio.unlock()` on
  `pointerdown`, `pointerup`, `touchend`, `click` and `keydown` (iOS counts
  the last four, not `pointerdown`). `unlock()` returns at once after the
  silent buffer has played on a running context.
- **What blocks the flick.** Menu, options sheet, confirm sheet, seam
  calibration and the open Tuning panel. A held puck is let go when one opens.
- **Tuning sliders.** `pushTuning()` saves at once and sends the new `cfg`
  250 ms after the last change.
- **Leaving.** `leave()` on two iPads sends `bye`, waits 150 ms, then stops.
  The host remembers a `bye` so the drop that follows does not replace
  "The other iPad left" with "dropped off". Question text: one iPad "Leave
  this match?", host "Leave the table? The match ends for both iPads.", guest
  "Leave the table?".
- **Waiting guest.** A transport `closed` before the first `cfg` returns the
  guest to the lobby with "The table was closed."
- **Restart** closes an open confirm sheet and the options sheet on both iPads.
- **Seam calibration** opens by itself the first time an iPad hosts
  (`settings.calibrated`), and from the menu after that.
- **Dialogs.** `#menu`, `#confirm`, `#options` and the match-over card carry
  `role="dialog"` and `aria-modal="true"`.
- **HUD bar sizes.** Names 16 px, round line 13 px, tag 11 px, message 18 px.

Not done in M3: a guest gets no round or match sound when it catches up by a
`state` jump; the match-over card in pass and play is upright for Player 1
only; landscape and phone widths are not laid out.

## 26. M4 as built (integration notes)

- **Where the bot runs.** `main.js` only (`planBotShot`, `botTick`). `table.js`
  knows the bot's seat (`botSeat: 1`) so the finger cannot shoot for it, and
  nothing else. The bot never runs on two iPads.
- **A bot turn.** When `table.canShoot(1)` first holds, the bot waits 700 to
  1500 ms, calls `chooseShot`, then moves the puck with `table.hold` for
  750 ms (across to its start `x`, a short draw back) and calls
  `table.fire(shot, 1)`. The table turns for the bot's shot as it does for a
  second player.
- **Pauses.** While a menu, sheet, the Tuning panel or calibration is open,
  or the page is hidden, the bot puts the puck down and starts its turn again
  afterwards.
- **Failure.** If `chooseShot` throws or returns a bad shot, the bot pushes
  straight up the middle at 75% of `maxSpeed`, so a match never stalls.
- **Levels.** Release error as a fraction of speed and in radians:
  easy 0.26 / 0.12, medium 0.12 / 0.055, hard 0.06 / 0.025. These are a
  guess at human-like accuracy and have not been tried against people.
- **Lobby.** `features.bot` is on: Home shows "Play the computer", Setup and
  the match options sheet show the level row, and the level is saved in
  `recRoom.settings.v1`.

## 27. Pucks: set E, ivory and obsidian (replaces the marks of sections 14 and 20)

Chosen on 2026-12-06 from `docs/ideas/rec-room-pucks.html`.

- **Look.** Polished resin in a brass body with a thin brass ring let into the
  top. Seat 0 is ivory (`#efe3c4`), seat 1 is black obsidian (`#131316`).
- **No printed marks.** The ring and the cross are gone. The players differ by
  lightness (the palest puck against the darkest), so it does not rely on hue.
- **`theme.js`.** `PUCK[seat]` is `{ name, fill, vein, pale, seed, shine,
  bounce }`. There is no `mark` field any more.
- **`view.js`.** `bakePuck` builds a sprite from `pkShadow`, `pkBody`, `pkSeat`,
  `pkCap`, `pkVeins`, `pkInlay`, `pkShine`. Sprites are still baked once per
  size and counter-turned so the shine stays under the lamp while the table
  spins.
- **Scoreboard dots.** A disc in `PUCK[seat].fill` with a brass rim and a thin
  brass ring, so the black dot shows on the slate.

## 28. Gutters and the fall off the board (changes sections 3 and 14)

Asked for on 2026-12-06: a puck that leaves the board should tip onto the
felt, lie there about a second, then go.

- **Geometry (`tuning.js`).** `puckRFrac` 0.055 (was 0.06), `gutterFrac` 0.115
  (was 0.07), `endFrac` 0.085 (was 0.03, now the far end only), new
  `nearEndFrac` 0.03 for the shooter's end. The side and far gutters are a
  little wider than a puck, so one lies flat in them. The board is 0.77 W wide
  (was 0.86 W) and still about seven pucks across. The board is no longer
  symmetric end to end.
- **Saved tuning.** The storage key is `recRoom.tuning.v2`, so old saved
  values do not bring the narrow gutters back.
- **`sim.js`.** `FALL_S` is 1.2 s (was 0.35). A falling puck still counts as
  moving, so the next turn starts once it has gone.
- **`view.js`, `fallen()`.** Works out which edge the puck crossed from its
  position, moves it from that edge to the middle of the gutter in 0.26 s,
  squashed along the way it falls (the tilt) and shrinking to 0.93 (the felt
  is lower), rocks once, shades it, and fades it over the last 0.22 s.
- **Tests.** The table test's shot speeds were found again by sweep for the
  new board (`D3` 5060, `D2` 4725).

## 29. No table turn against the computer (changes sections 18 and 26)

Asked for on 2026-12-06: the table only needs to turn when people sit at
both ends. Against the computer nobody sits at the far end.

- **`table.js`.** A solo table with a `botSeat` is `still` (new getter
  `table.still`). Its lane angle is 0 for both seats, so the computer's puck
  starts at the player's end and slides the same way. The SPIN phase is kept
  as a 400 ms beat between turns (`STILL_BEAT_MS`) with no angle change, and
  no `spin` event is emitted, so there is no turning sound. The `turn` event
  still fires when the beat ends.
- **`main.js`.** During that beat the message already names the next turn
  ("Your turn: flick a puck" or "The computer's turn") instead of "Table
  turning".
- **Unchanged.** Two iPads and pass and play turn the table as before.
- **Tests.** `recroom-table-test` scenario 14 plays a whole match against a
  bot seat and checks the angle stays 0 with no `spin` event, and that pass
  and play still turns.

## 30. Pair first, change games without leaving (changes sections 8, 9 and 21)

Two iPads used to pick a game, then host or join, and "Leave table" dropped the
link, so switching games meant pairing again. Now the link comes first and
outlives each game.

**Lobby flow (two iPads).** Home > **Two iPads** > `#screen-pair`: **Open a
table** (was Host) or **Join a table** (nearby list, code, QR link as before).
Once linked, both iPads show the **room**: the same Games and Setup screens,
titled "Table ABCD · pick a game", with `#room-status` saying how the link is.
Either iPad picks a game and its options and presses **Start on both iPads**
(`#btn-room-start`); Skee Ball has nothing to set and starts from its card. The
picker's own options are the ones used. The room's **Leave table** (the Games
screen's back button) ends the link. "Host" is no longer a word players see:
whoever opened the table is the authority behind the scenes.

```
createLobby({ ..., onPick(choice), onRoomLeave() })
lobby.showRoom({ code, status })   // the room; the link stays open (the lead owns it)
lobby.setRoomStatus(text)
lobby.hide()
lobby.show(message?, screen?)      // 'games': one iPad, back to its games list
choice = { game, target, scoring, frames, darts? }   // from this iPad's settings
```

`onStart` for two iPads now fires once they are linked, with `session.game`
null. One iPad is unchanged.

**Messages (lead).** Link messages, handled before any game sees them:

| `t` | from | fields | meaning |
|---|---|---|---|
| `game` | host | `n, game, what, by` | game number `n` starts (or, after a `sync`, is the one running). A guest ends any other game and waits for that game's `cfg`. `by: 'host'` makes the guest say "The other iPad picked …" |
| `room` | either | `n` | back to the picker. The host obeys only if `n` is its current game (a `room` from the game before is stale); a guest always obeys and takes `n` |
| `pick` | guest | `base, choice` | start this game. The host starts it only from the room, so a pick that crosses the host's own start finds it in a game and is dropped (the guest follows the host's `game`). `base` (the guest's last known number) is informational. The guest's "Starting…" falls back to the link line after 4 s if nothing comes |
| `sync` | guest | none | where is the host? It answers `game` (and passes the `sync` to the running game, which sends `cfg` and `state`) or `room` |
| `bye` | either | none | as before; a guest that gets it goes back to Home |

Every other message is a game's own. While a game is on, `send()` adds
`gm: <game number>` to it, and a device drops a game message whose `gm` is not
its current game's (or that arrives with no game on). So nothing from the last
game reaches the next one. (`g` is taken: the alley's messages use it.)

The host also says `room` when the link starts and whenever the guest comes
back while it is in the room; a guest sends `sync` on start, on coming back and
when its tab is shown again. A guest that reloads mid-game rejoins (as before)
and lands back in the game in progress.

**In the game.** The menu has **Change game** (asks first if a game is under
way: "This one ends on both iPads"): both iPads go back to the room. The
match-over cards' third button is now **Change game** too (Skee Ball's ticket
front keeps its "Leave" key, which does the same). **Leave table** stays in the
menu on two iPads. On one iPad the menu has Change game only, which goes back
to that way's games list. The seam gap is still lined up once per iPad (the
first game a host opens), not once per game.

## 31. Two iPads find each other (changes section 30's pairing)

Open a table, Join a table and the separate Join and Wait screens are gone.
Home > **Two iPads** goes to one screen, `#screen-pair`, where each iPad at once:

1. opens its own table (`transport.host()`) and shows its code big ("This iPad: ABCD");
2. announces it on the network as `{ code, mode: 'recroom', players: 'duo', looking: true }`
   and watches for others (`watchNearby`), keeping only `looking` tables that are not its own.

**Connecting by itself.** With exactly one other iPad found, the one whose code
comes later in the alphabet joins the other's table (its own closes); the
earlier one shows "Found WXYZ. Connecting…" and waits. So both never try at
once. If it is not joined within 15 s (`WAIT_JOIN_MS`), or an automatic join
fails or is cancelled, that code goes into `tried` and is offered as a button
instead of being tried again by itself. Two or more found: a list of codes to tap.

**The backup.** The QR code, link and "type the code" field come in after 8 s
(`BACKUP_MS`), or at once after a failed connect or when the iPad is offline.
Looking carries on underneath, and the code stays valid all the while.

**Stopping.** After 2 minutes with nobody found (`GIVE_UP_MS`) the table closes
and the screen offers **Keep looking**, so an iPad forgotten on this screen
cannot connect to someone later. When the page goes into the background (the
iPad locks, another app) looking stops; it starts again, with a new code, when
the page comes back. A table that could not be opened shows **Try again**.

A `?join=CODE` link and a guest's rejoin after a reload use the same screen
("Connecting to ABCD…" / "Rejoining ABCD…", with Cancel); a failure there
falls back to looking, with the error and the backup shown at once.

`transport.js` is unchanged (it is Air Hockey's too): this is all `lobby.js`.
Discovery needs both iPads behind the same public IP and the public Nostr
relays up; otherwise the backup is the way.

## 32. Tickets in every game: the fold-up stack, the tally and the payouts

Asked for on 2026-12-15 after a discussion: tickets stop being a show at the end of
Skee Ball and become a thing you collect. Three parts: (1) a torn strip folds up
at its perforations and drops onto a **stack** in the corner of your iPad; (2) a
**session** tally (tonight, while the iPads stay paired or until you go Home) and a
**lifetime** tally saved on the iPad; (3) **all four games pay out**, each for its own
good moments. Not in this round: the prize counter, the ticket muncher, the golden
ticket, the overflow across the seam.

### 32.1 Files and owners

| File | Owner | What |
|---|---|---|
| `public/recroom/tickets/payout.js` | W2 | pure: how many tickets a finished game pays, and why |
| `public/recroom/tickets/wallet.js` | W2 | session and lifetime counts, storage injected |
| `tools/recroom-tickets-test.mjs` | W2 | node test of payout and wallet |
| `public/recroom/tickets/strip.js` | W1 | the ticket strip, made general from `games/alley/tickets.js`, plus the fold and `collect()` |
| `public/recroom/tickets/stack.js` | W1 | the folded stack in a corner, its count, the tap sheet, a bundle's flight into it |
| `public/recroom/tickets/sounds.js` | W1 | print, tear, fold and land sounds (alley's `ticket` and `tear` voices moved here) |
| `public/recroom/tickets/booth.js` | W1 | the glue, one per page: wallet + stacks + strips wired together |
| `public/recroom/games/alley/tickets.js` | W1 | becomes a shim: re-exports `strip.js`, default title `TICKET_TITLE` |
| `public/recroom/dev/tickets.html` | W1 | audition page: print, tear, fold, stacks at several counts, two slots, the computer's strip |
| `games/alley/play.js`, `games/alley/front.js`, `games/bowling/play.js`, `games/darts/play.js` | W3 | each card prints from the booth, facts gathered, payout used |
| `main.js`, `hud.js`, `hud.css`, this contract, README | lead | the booth's life, shuffleboard's card, the `tix` message, session reset |

No file outside its owner's row is edited. Ask the lead if one must be.

### 32.2 `payout.js` (pure, no DOM, no storage)

```js
export const RATES = { ... };       // every number below, one object, so tuning is one edit
export const MIN_TICKETS = 2;       // nobody leaves with zero
export function payout(game, facts) // -> { total, lines: [{ text, n }] }
```

`game` is `'alley' | 'shuffleboard' | 'bowling' | 'darts'`. `won` in every
`facts` is `true`, `false`, or `null` (playing alone for a high score, or a tie:
no win bonus). Unknown or missing fields count as 0. `total` is a whole number
≥ `MIN_TICKETS`; `lines` add up to `total` and read as a receipt, biggest reason
first is not required, the order below is. When the rules give less than the
minimum, one line `"N for playing"` tops it up. Lines with n = 0 are left out.

| game | facts | pays |
|---|---|---|
| alley | `{ score, hundreds, lastBall, won, ticketPoints = 30 }` | 1 per `ticketPoints` points ("6 for 187 points"); 2 per 100 pocket ("4 for two 100s"); 10 if the last ball scored 100 ("10 for a 100 on the last ball"); 3 for the win |
| shuffleboard | `{ points, hangers, won, shutout }` | 1 per point you scored; 2 per hanger (a counted 4; under Difference, each seat's own counted 4s, see section 43); 10 for a shutout (you won, they scored 0); 3 for the win |
| bowling | `{ score, marks, won }` (`marks`: the sheet's marks per frame, `match.sheet(seat).map(f => f.marks)`) | 1 per 10 pins (floor); 1 per strike; 5 per turkey (each run of consecutive strikes across the game, in ball order, pays floor(run / 3)); 5 for a clean game (no open frame); 3 for the win |
| darts | `{ visits, bulls, doubleBulls, tons, maxes, checkout, won }` | 1 per visit thrown; 1 per outer bull (25); 2 per bull (50); 3 per ton (a visit of 100 to 179, not bust); 20 per 180; 5 for a checkout (the winning visit in 01) plus 10 more if it was 100 or more; 3 for the win |
| airhockey | `{ goals, against, won }` | 2 per goal you scored ("14 for seven goals"); 5 for a shutout (you won and `against` is 0); 3 for the win. Prints on lilac paper |

Words: "1 ticket" / "N tickets" is not used in lines; a line is `"<n> for <reason>"`,
numbers as digits, counts in words up to nine ("two 100s", "a turkey", "3 turkeys" is
fine as "three turkeys"). Keep each line under 32 characters.

### 32.3 `wallet.js`

```js
export const LIFETIME_KEY = 'recRoom.tickets.v1';          // localStorage: { lifetime }
export const SESSION_KEY  = 'recRoom.tickets.session.v1';  // sessionStorage: { me, p2, bot }
export function createWallet({ local, session } = {})      // default: globalThis.localStorage / sessionStorage, both may be missing or throw
wallet.add(who, n)      // who: 'me' | 'p2' | 'bot'; n whole > 0. Session[who] += n; lifetime += n unless who is 'bot'
wallet.session(who)     // number
wallet.lifetime         // number
wallet.resetSession()   // all three session counts to 0 (lifetime kept)
wallet.onChange(fn)     // fn({ who, session, lifetime }) after every add and reset; returns an unsubscribe
```

Storage that is missing, full or throwing is ignored (counts live in memory). A
corrupt stored value reads as 0. The session survives a reload of the tab (a guest's
rejoin), not a closed tab.

### 32.4 `strip.js`

`games/alley/tickets.js` generalised. Same timing, look and tearing. Changes:

- `createTicketStrip({ title = 'REC ROOM' } = {})`. `ticketText(n, title)`. Skee Ball
  passes `TICKET_TITLE`; the other three print the house ticket, "REC ROOM".
- Class names become `rr-ticket-*` (`rr-ticket-printer`, `rr-ticket-count`, …),
  style id `rr-ticket-styles`. `front.js`'s one rule on `.alley-ticket-count` becomes
  `.rr-ticket-count` (W3).
- **No more falling off the screen.** Once torn (tap, drag past the tear distance,
  Enter/Space) and let go, the strip **folds**: the tickets zigzag at the perforations,
  alternately folding toward and away from the viewer (3D, perspective), up into the
  top ticket, in about 450 ms, leaving a **bundle**: one ticket face on, with the folded
  edges showing as thin layered lines along its bottom and sides (more lines for more
  tickets, capped). Then `opts.onFolded({ rect, count })` is called with the bundle's
  client rect, and the strip hides the bundle (the stack flies its own copy).
  Reduced motion: no fold, the bundle shows for 150 ms and `onFolded` follows.
- `opts.onFold()` fires as the fold starts (the sound).
- `strip.collect()`: whatever state the strip is in, finish it: print the rest at once,
  tear (calling `onTear`), fold, `onFolded`. Returns true if it did anything. When the
  strip is not on screen (no size, or `display: none` above it), it skips the fold and
  calls `onFolded({ rect: null, count })` at once.
- `strip.receipt`: a `<p class="rr-ticket-receipt">` the card places where it likes;
  `print(count, { lines })` fills it with the lines joined by " · " (empty with no lines).
- `strip.count`, `strip.torn`, `strip.printed`, `strip.folded` getters.
- The `label` wording stays: "7 tickets", "7 tickets, torn off", "No tickets this time"
  (the last is no longer reachable from the games, MIN_TICKETS is 2, but kept).

### 32.5 `stack.js`

```js
export function createStack({ who, name, corner = 'bottom-left', flipped = false })
// corner: 'bottom-left' | 'top-left' | 'top-right'. flipped turns it 180° (the player at the top edge).
stack.el
stack.set(n, { bump = false } = {})   // the count shown; bump: a little hop and the count ticks up
stack.arrive(rect, n, onLand)         // a bundle flies from `rect` (client px) into the stack, lands (~400 ms), then set(n, bump) and onLand()
stack.setThem(n | null)               // duo: a second, smaller line "Them 21"
stack.setSheet({ lines })             // the rows the tap sheet shows (the booth fills it)
stack.show(on)
stack.dispose()
```

The look: folded buff tickets in a low pile, drawn in CSS, about 64 × 48 px. The
pile grows with `n % 100` (a few px, capped); every full 100 is a **brick** bound with a
red rubber band, beside the pile, up to five bricks, then "×N" on the last. The count
in a small brass tag under it, chalk digits (`var(--chalk)` on `var(--slate)` or the
room's own tokens, CONTRACT section 19), tabular. Safe-area insets respected. `z-index`
30 (over the game and its cards); a flying bundle 50. The stack takes taps (`pointer-events: auto`
on the stack itself only, 44 px hit area); everything else around it passes through.
A tap opens a small sheet beside the stack (turned with it when flipped): the booth's
lines, e.g. "Tonight 34", "This iPad, all time 1,280", "Them tonight 21". Tap anywhere
or wait 4 s to close. With 0 tickets the stack shows an empty spot: a faint outline and "0".

### 32.6 `sounds.js`

```js
export function createTicketSounds(audio)   // plays into audio.output ({ ctx, out } or null), as games/alley/sounds.js does
sounds.ticket()  sounds.tear()  sounds.fold()  sounds.land(size01)
```

`ticket` and `tear` are moved from `games/alley/sounds.js` (W1 may copy them; alley's
own stay where they are, W3 decides which Skee Ball uses). `fold`: three to five quick
paper flaps. `land`: a soft papery thud, fuller for a bigger bundle. Never throws; silent
while sound is off or locked.

### 32.7 `booth.js`

```js
export function createBooth({ audio, wallet = createWallet() })
booth.wallet
booth.setPlayers(kind)    // 'off' | 'one' | 'duo' | 'bot' | 'pass': which stacks exist and where
booth.show(on)            // the stacks (lobby screens: lead decides)
booth.whoOf(seat, me)     // 'me' | 'p2' | 'bot' | null (duo: the other seat is null, it prints on the other iPad)
booth.setThem(n | null)   // duo only
booth.resetSession()
booth.strip(who, { title } = {})  // a strip wired to this booth, see below
booth.onMine(fn)          // fn(sessionMe) whenever 'me' changes (the lead sends it to the other iPad)
booth.dispose()
```

Stacks by kind: `one` and `duo`: `me` bottom-right (`duo` also shows "Them"). `bot`:
`me` bottom-right, `bot` top-left, named "Computer". `pass`: `me` bottom-right named
"Player 1", `p2` top-left flipped named "Player 2". `off`: `me` only (the lobby).
(Built first at bottom-left / top-right: shuffleboard's one-iPad score cards sit in
those corners and the menu button is top-right, so the stacks moved.)

`booth.strip(who, { title })` returns a strip (32.4) whose `print(count, opts)` first
**credits** the wallet (`wallet.add(who, count)`) and marks `count` as pending for that
stack: the stack's shown number is the session count less what is still pending. When
the strip folds, the stack's `arrive(rect, …)` flies it in (or, with `rect` null, `set`
with a bump), and pending clears. `clear()` and `dispose()` of a strip that still has
pending tickets settle them with a bump (they were already credited: nothing is lost by
leaving the card). For `who === 'bot'` the strip tears and folds itself 1.2 s after it is
fully printed. The strip's sounds come from `sounds.js` unless `opts.onTicket` / `opts.onTear`
are given (Skee Ball keeps its own).

### 32.8 The games (W3, and the lead for shuffleboard)

Runners get `tickets` (the booth) in `startRunner`'s argument. Each result card:

- has `position: relative; overflow: visible` and a strip per **human or computer seat on
  this iPad** hanging from the card's bottom edge: one strip centred; two (pass and play, the
  computer) at 30% and 70% across, the seat 0 strip on the left;
- shows each strip's `label` and `receipt` on the card (with two strips, under a "Player 1" /
  "Player 2" or "You" / "Computer" heading each);
- calls `strip.print(payout(game, facts).total, { lines })` when the card shows, and
  `strip.clear()` when it hides (which settles anything not torn off).

Facts come from the end state where possible, else from events seen during the game
(a guest that rejoined mid-game may have missed some: fine). Duo: each iPad prints only
its own seat. One iPad alone for a high score: one strip, `won: null`. Facts per game:

- **Skee Ball:** `score` is this seat's total, `hundreds` the 100s it dropped (count them
  as they score), `lastBall` its game's `last`, `ticketPoints` from tuning.
- **Bowling:** `score`, `marks` from `match.sheet(seat)`.
- **Darts:** from every finished visit of that seat (`match.lastVisit` changing: `hits`, `total`,
  `bust`): visits, outer bulls (`ring === 'outer'`), bulls (`ring === 'bull'`), tons (100–179,
  not bust), 180s; `checkout` is the winner's last visit total in an 01 game, else 0.
- **Shuffleboard (lead):** points from the match, hangers from each round summary
  (`counted` value 4 for that seat; under Difference that seat's own counted 4s, not only the round winner's), shutout when won and the other score is 0.

### 32.9 Messages and session (lead)

Link message `tix` (either way, not a game message, no `gm`): `{ t: 'tix', n }`, this
iPad's own session total. Sent on every change of `me`, when the room is entered and
when the other iPad comes (back). The receiver shows it as "Them n". The session resets
when this iPad goes Home (leaves the room, or the one-iPad games list); a change of game
keeps it; a dropped link that comes back keeps it.

### 32.10 As built (2026-12-15)

- `strip.js`'s `onFolded` also gets `clone` (a copy of the bundle's top ticket) and
  `stack.arrive(rect, n, onLand, { clone })` flies that copy, so the bundle in the air
  is the one that was on the card.
- The stack's number is the wallet's session count less what is still on a card; the
  `tix` message sends the wallet's count at once, so "Them" can run ahead of what the
  other player has torn off.
- Checked in desktop Chrome at iPad size: all four cards (shuffleboard and bowling in
  pass and play, darts against the computer, Skee Ball alone and on two tabs), the fold
  and flight, the computer tearing its own strip, Play again settling an untorn strip,
  the session reset at Home and the lifetime count. Not on a real iPad: the 3D fold in
  Safari, the sounds by ear.

## 33. Real fanfold tickets, ticket colours, and Skee Ball's machine front (2026-12-15)

The user's notes after trying section 32, with photos of real arcade tickets: the stack must
look like real printed tickets, "the back-and-forth accordion look", because Rec Room is about
realism. And, of three mockups (`public/recroom/dev/alley-front-options.html`), Skee Ball's result
takes option **C, "standing at it"**: the lane tips away above and the machine's lower front fills
the screen. The front must be "as weathered as the rest of the game", and sit high on the iPad
"so that tickets have a place to come out". The user accepted these picks: one paper colour per
game; keep our ticket but add punched holes; the lane tips back as an animation; on two iPads
each player sees the front and their own tickets on their own iPad.

### 33.1 Files and owners

| File | Owner | What |
|---|---|---|
| `public/recroom/tickets/fanfold.js` (new) | W1 | the canvas painter of folded paper tickets, shared by the stack, the floor pile and the flying block |
| `public/recroom/tickets/stack.js`, `booth.js`, `dev/tickets.html` | W1 | the stack drawn with `fanfold.js`; the booth remembers each stack's runs of colour |
| `public/recroom/tickets/strip.js` | W2 | paper colours, punched holes, the fold into a pleated block, the floor mode |
| `public/recroom/games/alley/front.js`, `play.js`, new `games/alley/cabinet.js`, `dev/alley-front.html` | W3 | Skee Ball's result scene: weathered cabinet, the lane tipping back, the floor pile |
| `public/recroom/games/alley/view.js` | W3 | only to add `export` to drawing helpers it reuses (no change in what the game draws) |
| `main.js`, `games/bowling/play.js`, `games/darts/play.js`, this contract | lead | each game's paper colour |

### 33.2 `fanfold.js` (W1): one way to draw folded tickets

Pure canvas 2D, no DOM at import. Everything a pile looks like comes from here.

```js
export const PAPERS = {
  buff:   { face, faceDark, edge, ink, accent },   // Skee Ball (the existing ticket colours)
  pink:   { ... },                                 // bowling
  orange: { ... },                                 // darts
  green:  { ... },                                 // shuffleboard
};
export const PAPER_OF = { alley: 'buff', bowling: 'pink', darts: 'orange', shuffleboard: 'green' };
export function paperOf(name)   // PAPERS[name] or PAPERS.buff

// A fanfold pile standing on a surface, seen from slightly above and in front.
// (x, y) is the middle of its base on the surface, in canvas px; `size` is one ticket's long side in px.
// runs: the strips in it, oldest first, [{ paper: 'pink', n: 12 }, ...].
// loose: how many of the newest tickets hang off it in a loop rather than lie folded (0..6).
// packed: 0..1, how tightly the older pleats are squeezed (1 = a brick of edges, as in a photo of a long run).
// seed: the same seed draws the same pile.
export function paintPile(ctx, { x, y, size, runs, loose = 0, packed = 0.6, seed = 1 })
// -> { left, top, right, bottom } the box it drew in (canvas px), for callers that size their canvas.
export function pileBox({ size, runs, loose, packed })   // the same box without drawing

// A banded brick of 100: tickets stacked flat, edges slightly uneven, a rubber band across.
export function paintBrick(ctx, { x, y, size, paper, angle = 0, seed = 1 })
```

What it must look like (the user's photos): pleats alternate in lean, each lit on one face and
shaded on the other; the crease edges show the scalloped perforation and a punched hole; slivers
of print (title, the red serial) on the faces that show; slightly different paper tone per run;
soft contact shadow on the surface; a little wear (a dog-eared corner, a crushed pleat). Up to a
few hundred tickets must draw in a few ms (draw the pleats far back as edges only).

### 33.3 The stack (W1)

`stack.js` keeps its API (section 32.5) and adds `stack.setRuns(runs)`. It draws on a canvas
(device pixel ratio aware) with `paintPile` and `paintBrick`: the pile shows `n % 100` tickets
as pleats, each full 100 is a brick beside it (up to five, then "×N" as now). The newest strip's
last few tickets loop off the pile. About 140 × 100 CSS px for the art; the count tag stays.
Redraw only on change. `booth.js` keeps, per stack, the runs `[{ paper, n }]` of tonight's
tickets (in sessionStorage with the session; reset with it) and gives them to the stack;
`booth.strip(who, { title, paper })` passes the paper to the strip and records the run on print.
The flying bundle arriving at the stack is the strip's pleated block (33.4), not one flat ticket.

### 33.4 The strip (W2)

- `createTicketStrip({ title, paper = 'buff' })`: the ticket face takes that paper's colours
  (ink stays dark; the serial stays red unless the paper is red-ish, then dark).
- **Punched holes:** a round punched hole centred on every perforation between tickets (as on
  the user's photos), through which the background shows.
- **The fold:** on tear the strip concertinas, as now, but ends as a **pleated block** seen
  slightly from above (drawn with `paintPile`, `packed` high, no loose tail) rather than one
  ticket face-on. `onFolded({ rect, count, clone })`: `clone` is that block (a canvas), so the
  stack flies it in.
- **Floor mode** (Skee Ball): `strip.setFloor(px | null)`. With a floor, the strip hangs at most
  `px` (client px from the slot to the floor); tickets printed after that fold onto the floor
  under the slot, back and forth, into a growing pile drawn with `paintPile` (`packed` low, the
  newest few in a loose loop), each new ticket visibly laying itself down on it. The hanging
  part stays grabbable; tearing takes the hanging part and the floor pile together, which fold
  into one block and fly to the stack. `collect()` does the same. Without a floor: as today.

### 33.5 Skee Ball's result: the machine front (W3)

On game over, instead of a card over the dimmed game:

1. **The lane tips back** (about 1 s, ease in-out; instant with reduced motion): the game canvas
   gets a CSS 3D transform (perspective, `rotateX`, scale, translate) so the machine's near end
   meets the top lip of the front at about **18%** of the screen height and the lane recedes above
   it, as wide as the front at the lip. The alley's own DOM readouts over the lane are hidden while
   the front shows. Play again / a restart from the other iPad tips it back the same way.
2. **The scene** (a full-screen layer over the canvas, under the menu button; not a modal, no dim):
   a dark room wall at the sides of the tipped lane; a yellow lip/rail at 18%; the cabinet's front
   face from there down to the floor at about **84%**, with angled side walls (as in mockup C); a kick
   plate at its foot; arcade carpet below with a worn patch in front of the machine. Painted on a
   canvas by `cabinet.js`, **weathered with the same hand as the lane**: reuse `view.js`'s chips,
   screws, alloy plates, wear and grime (export them; no copies), seeded so it is the same each
   time. Chipped and scuffed red enamel (worst at shoe height and the edges, dulled where people
   lean), yellow trim worn through at the corners, a scuffed kick plate.
3. **The panel** (`front.js`'s DOM: result window, Leave and the steel blocks, the ticket door,
   Play again) sits in the face from about **20% to 50%** of the height, scaled to the face's width
   (larger than today), with no card corners or shadow: its red is the cabinet's. Its top and sides
   are the machine. A `pointer-events: none` wear canvas over it adds what CSS cannot: haze and fine
   scratches on the glass window, scratches and a hand-polished patch on the steel by the buttons,
   grime in the corners, worn paint at the door's edges.
4. **The tickets** come out of the dispenser slot at the panel's foot (about 50%) in floor mode
   (33.4): they hang down the lower cabinet to the carpet and fold into a pile on the floor in
   front of the machine. The receipt line and count stay where they are on the panel.
5. Resize and the iPad's orientation re-lay everything. Dispose removes the scene and resets the
   canvas transform. The corner stack (section 32) still shows, over the carpet.

### 33.5a Paper colours (lead)

Each game passes its paper to `booth.strip`: Skee Ball `buff`, bowling `pink`, darts `orange`,
shuffleboard `green` (`PAPER_OF`).

### 33.6 Three ways for Skee Ball's tickets to land (to choose from)

The user, mid-build: "an option that has the bottom of the iPad as a physical barrier or floor.
When things print out of the printer, it hits the bottom ... it starts to kind of bunch up on the
bottom ... I still want the user to be able to rip them off ... maybe we try an option that doesn't
have the tickets hanging past the viewport ... I'd like to have multiple options to choose from."

The options; no ticket ever goes past the screen's bottom edge in any of them:

| Option | Where is the floor? | What the tickets do |
|---|---|---|
| `pile` | the carpet, at ~84% | (33.4) they fold back and forth into a fanfold pile, seen slightly from above |
| `bunch` | the screen's bottom edge: the cabinet's kick plate runs to the very bottom and the edge is a hard floor | the strip comes down, hits the edge and buckles into a tight concertina standing on edge, seen straight on. The zig-zag pleats grow sideways from under the slot, pushing each other over and leaning, and the last ticket or two arch up off the edge before they settle |
| `slump` | the screen's bottom edge, as for `bunch` | the strip hits the edge and slumps into loose loops and curls that pile up to the sides, one loop flopping over another, untidy like the loose end of a real run |

- **Strip (W2):** `strip.setFloor(px | null, { style = 'pile' } = {})`. Each style is drawn on the
  floor canvas. `bunch` and `slump` are side-on: the canvas's bottom is exactly `px` below the slot,
  and nothing draws below it. The hanging part between the slot and the floor stays the grab
  target. A tear (tap or drag) takes the hanging part and the floor tickets together, and they fold
  into the block as in 33.4. `collect()` and `clear()` work the same in every style.
- **Scene (W3):** the style is chosen with `?tix=pile|bunch|slump` on the page URL, else from
  `localStorage['recRoom.dev.alleyTix']`, else `pile`. For `bunch` and `slump` the cabinet runs to
  the bottom edge (no carpet), and `setFloor` is given the distance from the slot to the bottom
  edge. `dev/alley-front.html` gets three buttons to switch between the options live.

## 34. Real paper: the ticket strip as 3D paper with physics (test page first) (2026-12-15)

The user, on the three landing styles of 33.6: "none of them look real enough to implement." Why:
the folds are drawn, not paper bending; the motion is scripted (nothing falls, catches, slides or
settles); and the hanging strip (a DOM element) and the floor art (a canvas in another projection)
never read as one strip. The user accepted the fix: the strip becomes a physical paper ribbon,
simulated and drawn in 3D, so the folding is never hand-drawn. **First a standalone test page**
judged by the user before anything touches a game.

### 34.1 Files (one worker, W4)

| File | What |
|---|---|
| `public/recroom/tickets/paper/sim.js` | the simulation: pure JS, no DOM, node-importable, deterministic for a seed |
| `public/recroom/tickets/paper/render.js` | WebGL2 drawing of the sim (hand-written, no library) |
| `public/recroom/tickets/paper/texture.js` | the ticket face and back painted to a canvas atlas (same artwork as `strip.js`'s `ticketText` and `fanfold.js`'s `paperOf`), alpha for the punched holes and notches |
| `public/recroom/dev/paper.html` | the test page |
| `tools/recroom-paper-sim-test.mjs` | node checks of the sim |

Imports allowed: `tickets/strip.js` (`ticketText`, `HOUSE_TITLE`) and `tickets/fanfold.js` (`paperOf`). No other file changes.

### 34.2 The simulation (`sim.js`)

- **Units:** metres and seconds. A real ticket is about 5.1 cm × 2.5 cm (2 in × 1 in); our ticket's proportion (105 × 250) is kept, so 2.5 × ~6 cm. Paper ~0.2 mm thick; collision thickness may be exaggerated to ~1.5 mm for stability.
- **Model:** position-based dynamics (XPBD) on a particle grid, a few particles across the width (3–4) and several along each ticket (5–7), with
  stretch constraints (nearly inextensible), shear, and bending constraints that are **stiff
  inside a ticket** (card stock is springy, slight curl allowed) and **weak along each perforation**
  (a hinge). Real ticket stock is fanfolded in the machine's box, so each perforation crease has
  a **remembered fold direction that alternates** (+, −, +, ...): a small rest angle bias. That
  memory is why a real strip refolds into a fanfold when it lands.
- **Collision:** floor plane; the cabinet's face plane (the strip hangs in front of it, can rub on
  it); the slot's lips; **self-collision** (particle–particle and particle–triangle enough that
  stacked pleats rest on each other, never pass through), with friction (paper on paper high,
  paper on floor medium). A spatial hash keeps it cheap.
- **Feeding:** the dispenser pushes paper out of the slot at a set feed speed (tickets per
  second, the existing `printPlan` budget as default): new particles are created inside the slot,
  driven by kinematic rollers until they pass the lip, then released to the sim.
- **Tearing:** a perforation tears when its stretch over the hinge exceeds a threshold, or on
  demand. A grab: pick the nearest particle under the finger (ray against the mesh), move a soft
  kinematic target with the finger (a point-to-target constraint, not teleport) so the paper drags,
  swings and stretches. A sharp tug tears at the perforation nearest the slot (the weakest link,
  as on the machine); a tap tears there with a little tug. The torn run is then a free piece that
  falls, slides and settles.
- **Stability and speed:** fixed timestep (e.g. 1/120 s, 2–4 substeps per frame), no explosion at
  any count up to 100 tickets, sleeping of settled particles so a settled pile costs nothing.
  Budget: ≤ 4 ms of sim per frame for 60 tickets on a desktop; iPad must hold 60 fps.
- **API sketch** (W4 may refine and document): `createPaperSim({ seed, ticket: {w, h}, floorY, faceZ, slot: {x,y,z, w}, feedRate, hingeStiffness, memory, ... })` → `{ feed(n), step(dt), grab(ray), drag(target), release(), tearAtSlot(), pieces, particles, triangles, uv, setFloor(y), reset() }`.

### 34.3 The drawing (`render.js`, `texture.js`)

- WebGL2, one draw call for the paper mesh (positions streamed each frame; normals recomputed),
  two-sided: the printed face on one side, plain paper with faint show-through on the back.
- **Light:** one warm key light from above-front (the arcade's ceiling), a cool weak fill, ambient;
  paper's soft diffuse with a gentle sheen at grazing angles; slight subsurface (light through thin
  paper: backlit pleats glow a little warmer).
- **Shadows:** a shadow map from the key light onto the floor, the cabinet face and the paper
  itself (pleats shadow each other); soft (PCF). Contact darkening where paper touches the floor.
- **Texture:** the ticket face from `ticketText` (title, ONE POINT, serial in red) at high
  resolution, a paper fibre/noise, the edge cut slightly darker, punched holes and edge notches as
  alpha (discard), slight print mis-registration and ink wear. Each ticket gets its own serial
  (a texture atlas of N faces, or serial digits drawn in the shader from a digit strip).
- **Camera:** a perspective matching standing in front of the machine (Skee Ball's option C),
  slot about mid-screen; also an orbit toggle on the test page to inspect the paper from any side.
- Device pixel ratio aware; MSAA (or FXAA) so paper edges are clean.

### 34.4 The test page (`dev/paper.html`)

A plain backdrop: a red cabinet face with the slot, and a floor. Controls: Print N (9 / 29 / 60),
Floor: carpet in front of the machine / the screen's bottom edge; paper colour (4); hinge
stiffness, fold memory, friction sliders; slow motion; orbit camera; reset; fps and sim ms shown.
Touch and mouse: grab, drag, tug to tear, tap to tear. Works at 768×1024 and on a real iPad.

### 34.5 Done means

The paper prints out of the slot, hangs, meets the floor and folds itself into a pile that looks
like the user's photos; it can be grabbed, swung and torn; the torn piece falls and settles; 60
tickets run smoothly; node checks show no tunnelling through the floor or itself and no explosion.

### 34.6 Standing rule: real-time 3D by default (the user, 2026-12-15)

"Going forward I always want real-time 3d if it will help the look and feel of the app to make it
more realistic and fun." Any new object that falls, folds, rolls, stacks, bends or answers a touch
is built in real-time 3D (hand-written WebGL2, physics where motion matters) from the start, not
faked in 2D canvas or CSS. Menus and text stay 2D. iPad at 60 fps; settled scenes sleep.

## 35. The real paper goes into Skee Ball (2026-12-15)

The user approved the 3D paper test page ("Yes, put it in"). Skee Ball's machine front (section 33.5)
now prints real 3D paper instead of the DOM strip. The other three games keep the DOM strip for now.

### 35.1 Owners (three workers in parallel)

| File | Owner | What |
|---|---|---|
| `tickets/paper/render.js` | W5 | transparent "shadow catcher" mode and a camera fitted to the screen (35.2) |
| `tickets/paper/strip3d.js` (new), `tickets/booth.js`, `dev/paper-strip.html` (new), `tools/recroom-paper-strip-test.mjs` (new) | W4 | the strip API over sim + renderer, input, and the hand-off to the stack (35.3) |
| `games/alley/cabinet.js`, `front.js`, `play.js`, `dev/alley-front.html` | W3 | the scene uses it (35.4) |

`sim.js` stays W4's. `texture.js` stays W5's.

### 35.2 Renderer additions (W5)

- `createPaperRenderer(canvas, sim, { transparent: true, ... })`:
  - The canvas clears to transparent, with a premultiplied-alpha context.
  - The cabinet face and the floor are **shadow catchers**: they draw no colour of their own, only black with alpha = (the key light's shadow × strength + contact darkening).
  - The 2D-painted cabinet and carpet underneath show through, with the paper's shadows on them.
  - No slot plate, no carpet, no enamel.
  - The paper itself is drawn exactly as on the test page. Keep it tuned so it sits well on the 2D scene's warm, dim lighting.
- `fitCamera({ vw, vh, slot: { x, y, w }, floorPx, elevationDeg = 20 })` (exported, pure) returns a camera `{ eye, target, fov, ... }` usable by `render()`, such that:
  - the sim's slot centre projects to screen px (`slot.x`, `slot.y`);
  - a ticket's width at the slot projects to about `0.9 * slot.w` px;
  - the line where the cabinet face meets the floor projects to screen y = `floorPx`.

  Bend the scene to fit if necessary. In the sim, choose `floorY` from `floorPx`, or return the sim `floorY` to use. Document exactly what it returns and what the caller must pass to the sim. For a floor at the screen's bottom edge, `floorPx = vh`.
- `pickRay(px, py)` must work in screen CSS px against the fitted camera.
- DPR aware. Resizing must not leak GL resources.

### 35.3 `strip3d.js` (W4): the same strip API, in real paper

`createPaperStrip({ title, paper, seed })` returns the strip API of section 32.4: `el, label, receipt, print, clear, collect, dispose, count, torn, printed, folded, setFloor`.

**Layout and drawing**
- `el` is a full-size layer (`position:absolute; inset:0; pointer-events:none`) holding the WebGL canvas. The caller puts it in the scene.
- `layout({ vw, vh, dpr, slot: { x, y, w }, floorPx, floor: 'carpet' | 'edge' })`: placement in screen CSS px. It uses W5's `fitCamera` and sets the sim's floor. It may be called again on resize; settled paper stays where it lies.
- `label` and `receipt` are the same DOM elements and classes as strip.js's, so `front.js` places them as now.
- The render loop runs only while something is awake or animating, and stops when the pile sleeps.

**Printing**
- `print(count, { lines, onTicket, onTear, onFold, onFolded, onPrinted })` feeds `count` tickets at the existing print budget.
- `onTicket` fires as each ticket clears the slot lip, which drives the print sound.

**Tearing by touch**
- Pointer input is listened to on `document` in the capture phase. A pointerdown whose ray hits the paper is taken: `stopPropagation` and `preventDefault`. Anything else passes through to the panel's buttons and the game.
- Grab, drag, swing; a sharp tug tears at the slot (sim `tugSpeed`). A tap on the paper tears at the slot with a little tug.
- Keyboard: Enter or Space on a focusable proxy tears it.
- `onTear(count)` fires on the tear.

**The hand-off (one event for the booth: `onFolded({ rect, count, clone })`)**
- After the tear, the torn paper falls and settles on the floor pile, at most about 1.5 s.
- Then `onFold` fires, and the pile is snapshotted: the paper only, alpha, cropped to its screen bounding box, into a 2D canvas.
- `onFolded` fires with `rect` = the box on screen, `clone` = that canvas (style width and height in CSS px, as strip.js does), and the count.
- At that moment the paper is removed from the sim, so the stack's flight carries the pile away.

**Other methods**
- `collect()`: tear at once and hand off as above, without waiting for a touch.
- `clear()`: removes all paper at once.

**Reduced motion**
- Print the whole run and settle it with no visible animation: step the sim ahead off-screen.
- A tear hands off at once.

**Booth**
- `booth.strip(who, { title, paper, kind: 'paper' })` uses `createPaperStrip`. The default `kind` stays the DOM strip.
- Everything the booth does around it (crediting, pending, gen, bot auto-tear) is unchanged.

**Test page and checks**
- `dev/paper-strip.html` shows `createPaperStrip` over a plain 2D-painted backdrop (a red rectangle face, a dark floor band, a slot), with a booth stack. It has buttons for print, collect, clear, floor carpet/edge, and resize.
- Node test: sim + strip logic where it can run headless, such as print counts, tear handing off once, `clear()`, `collect()` and reduced motion.

### 35.4 The scene (W3)

- Skee Ball asks the booth for `kind: 'paper'`.
- In `cabinet.js`, the strip's `el` goes in the front layer above the cabinet canvas and panel, under the corner stack.
- `strip.layout(...)` is called from the scene's `layout()` with:
  - the dispenser slot's screen position and width (the bezel);
  - `floorPx` = the carpet line (pile) or `vh` (edge);
  - `floor` mode.
- The floor setting replaces 33.6's three styles. `?tix=` / `localStorage['recRoom.dev.alleyTix']` become `carpet` (default) or `edge`. Old values map over: `pile` → `carpet`, `bunch`/`slump` → `edge`.
- The cabinet must look right with the paper's shadows falling on it: the shadow catchers in 35.2.
- Remove the DOM-strip-specific code paths (the 0×0 slot mount and the setFloor styles) once the paper works.
- Keep `createFront` working with the DOM strip for `dev/alley-front.html`, or move that page to the paper strip.

## 36. Real 3D paper in Bowling, Darts and Shuffleboard (2026-12-15)

The user asked for the other three games to get the 3D paper too ("Yes, bring it over").

These games have no machine. Their tickets come out of the game-over card that floats over the dimmed
game. The paper now feeds from a **dispenser slot built into the card's lower edge**. It falls to the
**screen's bottom edge, which is the floor** (`floor: 'edge'`), and bunches up there. Rip by pulling,
tap to tear, and the hand-off to the corner stack all work as in Skee Ball (35.3; `RIP_PX` 40). Paper
colours: bowling `pink`, darts `orange`, shuffleboard `green`.

### 36.1 Owners (four workers in parallel)

| Files | Owner | What |
|---|---|---|
| `tickets/paper/render.js` | W5 | `fitCamera` gains `roll` (0 or 180°) for a turned card |
| `tickets/paper/strip3d.js`, `sim.js`, `booth.js`, `stack.js`, `dev/paper-strip.html`, `tools/recroom-paper-*.mjs` | W4 | `layout` gains `box` and `flipped`; two strips on one screen; the hand-off from a turned strip |
| `games/bowling/play.js`, `games/darts/play.js` | W6 | the card's slot(s) and the paper strips |
| `main.js` (shuffleboard part only), `hud.js`, `hud.css` | W7 | the same for Shuffleboard's card |

### 36.2 The strip API additions (W4, with W5's `roll`)

```js
strip.layout({ vw, vh, dpr, slot: { x, y, w }, floorPx, floor: 'edge',
               box: { x, y, w, h } /* optional */, flipped: false /* optional */ })
```

- **Coordinates.** All of them are screen CSS px, as before.
- **`box`.** The canvas covers only `box`: the region the paper can reach, from the slot down to the floor and a ticket-pile's width either side. It does not cover the whole screen, so two strips don't each draw a full-screen canvas at DPR 2. If `box` is omitted, the canvas is full screen, as today.
  - The camera still projects the slot and floor to the given screen px.
  - `pickRay` still works in client px.
  - The hand-off `rect` is in client px.
- **`flipped`.** Set it for a card turned 180° for the player across the table (pass and play).
  - The paper hangs **up** the screen from a slot on the card's top edge, as seen by us. To the player across the table that is down.
  - `floorPx` is then the screen's top edge (0, or a few px in).
  - It works by a camera rolled 180° (W5's `fitCamera({ ..., roll: 180 })`), so the sim is unchanged.
  - Dragging and ripping follow the turned view.
  - The hand-off clone is drawn as seen, and the stack's flight handles it as today's `flipped` stack does.
- **Two strips at once.** Two strips on one screen (two players printing on one iPad) must both work:
  - two WebGL contexts, each with its own `box`;
  - pointer capture takes only rays that hit that strip's paper;
  - no shared state.

  Keep the GPU cost sane on an iPad: render only while awake, sleep when settled.
- **The face plane** (the shadow catcher behind the paper) catches only a faint shadow here, since the paper hangs in front of a card or the dimmed game. Add `faceShadow` (0..1) to `layout`, defaulting to the 35.2 strength. The games pass about 0.5.

### 36.3 The games (W6 for bowling and darts, W7 for shuffleboard)

- Ask the booth for `kind: 'paper'` with the game's paper.
- **The slot.** Give the card a slot: a small dark dispenser opening with a metal bezel, about 96 px wide, at the card's bottom edge, one per printing seat. With two strips, the slots sit at about 30% and 70% of the card's width, as today's columns do. The paper's `slot.w` is the opening's width.
- **Layout.**
  - Append each strip's `el` to a layer above the overlay's dim and the card, and under the corner stacks.
  - Call `layout` with `slot` (the opening's centre and width in screen px), `floorPx: vh`, `floor: 'edge'` and `box`.
  - With a card turned 180° (pass and play, the second seat's card), use `flipped: true`, put the slot on the card's top edge as seen, and set `floorPx` to 0.
  - Re-layout on resize, rotation, and the card changing size.
- **Placing the card.** The card sits high enough that the paper has room to fall. Move it up if needed: the card's top at about 8% of the screen, or 8% from the bottom when turned.
- **Labels.** The receipt line and the ticket count labels stay in their columns on the card as now.
- **Clearing.** `clear()` the strips on Play again, new match, leaving, and `dispose`.
- **The computer's strip.** The bot's strip (darts and bowling against the computer) prints and tears itself through the booth as now (`collect`).

### 36.4 The glass, and the slot's size (lead, after the first look)

- **The glass.** On an `'edge'` floor the screen's glass is a wall. It stands `EDGE_DEPTH` (0.066 m, a little more than a ticket) in front of the face, as `sim.params.frontZ`. The heap bunches up behind it into a standing fanfold. Without it, the paper slid toward the viewer and off the bottom of the screen.
- **The floor line.** `layout` lifts the face/floor line until the foot of the glass shows 2.5% of the screen height above the edge. It does this by a short search over `fitPlacement`.
- **The slots.** These games' dispenser slots are 68 px wide (the opening is 62). The tickets are about 55 px wide, so a 14–40 ticket heap fits under the card in landscape as well as in portrait.

## 37. The corner stack in real 3D (2026-12-15)

The user asked for it: "make the corner stack real 3D too". It follows the standing rule in 34.6.

### 37.1 What the player sees

The corner stack is a small lit 3D scene. It uses the same paper, shading, shadows and per-game paper colours as the strip (section 35).

- **The pile.** Under 100 tickets is a real fanfold block: pleats folded back and forth at the perforations. The tickets are printed face and plain back, with holes and cut-edge thickness. It lies on the floor, a little untidy, and a few loose pleats slump over the side.
  - Runs of each paper colour sit in order, oldest at the bottom (`setRuns`).
  - The block grows taller as the count goes up.
- **The bricks.** Each 100 becomes a squared-up 3D brick of folded tickets with a red rubber band around it, beside the pile. Up to `MAX_BRICKS` are drawn, as now, and the `×N` tag stays.
- **The camera and light.** The camera looks down at about 35–45° from the front. The key light matches the strip's. There is a soft contact shadow on the floor and no background: the canvas is transparent over the game.
- **Landing.** When a bundle lands (`arrive`), the clone flies in as now. On touchdown, the new pleats drop onto the top of the pile, settle with a small physical bounce, and the pile compresses a touch. It is not a CSS squash any more. Bumps (`set(n, {bump:true})`) give a small hop.
- **Rendering.** The scene draws only while something moves, then sleeps: no rAF loop while still.
- **Unchanged.** The brass tag and count, the tap sheet, `setThem`, the corners and `flipped` all stay exactly as they are.

### 37.2 Owner and files (one worker, W8)

- **New `tickets/paper/stack3d.js`:** `createStack3D(canvas, { seed, flipped })` returns `{ resize(w, h, dpr), set({ count, runs }), land(newCount, runs), hop(), dispose(), ok }`.
  - `ok` is false when WebGL2 is missing. The stack then falls back to today's 2D canvas painting.
  - Build the meshes procedurally: pleat polylines with a slight bend and per-ticket jitter, or settle a small `createPaperSim` run offline if that is cheap enough (under ~30 ms per change on an iPad).
  - Re-use `render.js`'s shaders and texture atlas where possible. Adding a mesh path to `render.js` is allowed if the strip's output and tests stay identical.
- **`tickets/stack.js`:** `paint()` and the landing go through `stack3d` when it is `ok`. Everything else stays.
  - The art box may grow a little, up to about 190×120 CSS px, if the 3D needs it.
  - The flyer's landing target moves to the top of the 3D pile.
- **New `dev/stack3d.html`:** stacks at counts such as 0, 1, 7, 29, 99, 100, 157, 640, in all four papers and mixed runs, with buttons to land 5, 29 and 100.
- **Node checks:** extend `tools/recroom-tickets-test.mjs` only by adding a separate file, `tools/recroom-stack3d-test.mjs`. Another session is editing `recroom-tickets-test.mjs`, so do not touch it.
- **Performance.** At most four WebGL contexts are on screen at once: two stacks and two strips. Each stack context is small. Keep frame time low on an iPad, and keep the canvas at the art box's size × DPR.

### 37.3 Do not touch

`tickets/fanfold.js`, `tickets/payout.js`, `lobby.js`, `index.html`, `style.css` and `tools/recroom-tickets-test.mjs` (another session's Cornhole/Pop-A-Shot work is in them, uncommitted), and the games.

### 37.4 Bigger (2026-12-16)

The user asked for the stack to be bigger. The corner art is now `SCALE` 1.45 times its 190×120 frame, which is 276×174 CSS px. The 3D camera fits the box, so the pile grows with it. The 2D fallback draws in the old frame, scaled.

## 38. After the first play on an iPhone (the owner, 2026-12-16)

The owner played Cornhole and Pop-A-Shot solo on an iPhone (nothing on iPads yet) and asked for the
six things below. Four workers in parallel on disjoint files; the lead keeps `main.js`, `lobby.js`,
`index.html`, `tickets/booth.js`, `tickets/stack.js` and the wiring between packages. Nobody commits
but the lead. Two iPads must look and play exactly as before unless a line here says otherwise.

### 38.1 The corner stack is hidden during play (lead)

"I don't need to see the tickets during gameplay." The stacks show in the lobby's games and setup
screens as before. In a game a stack shows only while one of its strips is out: from `print(n > 0)`
until that strip's `clear()` or `dispose()`. `booth.setPlaying(on)`; `main.js` calls it.

### 38.2 Tall screens: use the height (workers H and CV)

On one device the picture was a fixed 820 : 1180 frame, cropped at the sides on a phone, so the game
filled only part of a tall screen. On one device (`kind 'solo'`) the picture now takes the screen's
own shape when the screen is taller than 820 : 1180, and each game's camera composes for it: the
play reaches from the bottom edge to near the top, with nothing dead below the hand. At 820 : 1180
and wider nothing changes. The two-iPad cameras do not change. Flick strength stays in screen
heights per second, so check that a comfortable thumb flick on a phone is neither an air ball nor
over the top, and retune only solo, tall-screen values if it is.

Cornhole's scores (worker CV): on a tall screen the scoreboard leaves the top middle for a slim
column at a side edge, clear of the board and the flight, readable at a glance.

### 38.3 Pop-A-Shot's result is the front of the machine (worker H)

As Skee Ball's (33.5, 35.4): at the horn the view goes down to the lower front of the machine,
weathered and real (worn paint, scuffs, a coin door, a ticket dispenser), the result reads on the
machine, PLAY AGAIN and CHANGE GAME are on it, and the real paper strip hangs from the dispenser
to the floor. It is the 3D machine itself (34.6), not a CSS panel; the two buttons keep real DOM
buttons over them for touch and for reading aloud. No real logos; the name still comes only from
`games/hoops/name.js`.

### 38.4 Cornhole in three places (worker CA, wiring by the lead)

`place`: `'yard'` (as built, the default) | `'arcade'` (indoors: carpet, neon, machines along the
walls) | `'beach'` (sand, the sea and its surf beyond the board, late sun). The same board, bags and
physics everywhere. `view.setPlace(name)`; the runner gets `o.place` and the lobby's setup screen
asks, as it asks for the breeze; on two iPads the host's choice goes in the start message. CV keeps
every camera's top edge on ground no farther than 12 m past the foul line; CA dresses each place out
to 14 m and to the sides of the widest picture, so no camera sees an end of the world.

### 38.5 Hold the torn strip (worker T)

After the rip the strip stays in the hand: its torn end follows the finger, the rest hangs and
drags as paper does, and the pleats lying on the floor open again as they are lifted. Taking the
finger off lets it go: it falls, folds and goes to the pile as today (`onFolded`, the flight to the
stack). The strip API to the booth and the games does not change. It must look and feel right: real
paper physics, 60 fps on an iPad, asleep when nothing moves.

**As built (worker T, 2026-12-16).**

- **The hold (`sim.js`).** At the rip, `sim.hold()` turns the finger's grab into a hold: the particle under the finger (or, on the stub left in the slot, the torn end just below it) gets infinite mass and follows the finger, smoothed (`holdTau` 16 ms, at most `holdSpeed` 6 m/s). Before the rip the grab stays the soft pull it was.
- **The paper keeps its length.** While held, each particle of the held piece is kept no farther from the hand than the paper between them is long (long-range tethers, after the stretch pass). The softer perforation edges count as plain paper once torn off.
- **Pleats.** Nothing is animated. Lifted creases open under the hanging weight, one after another as they leave the pile. Lowered, they fold back by the fold memory they always had. In the hand the creases are a little stiffer (`holdHinge` 0.6), so a held strip hangs in a loose zigzag, not a flat ribbon.
- **Let go.** The throw is capped at 1.6 m/s. For 3 s after a let-go, and while held, fast paper takes 5 substeps instead of 3, so a dropped strip piles up instead of passing through itself.
- **Sleep.** A hand holding still lets the paper settle and go dormant, about 1–2 s; it then costs nothing. A finger moving more than 0.4 mm wakes it. In the hand, paper resting on the floor may sleep a particle at a time.
- **Where the finger is (`strip3d.js`).** The finger moves in the upright plane through the grabbed point that faces the camera, parallel to the cabinet face. It is clamped 6 mm above the floor, 4 mm in front of the face, and 4 mm behind the glass on `'edge'` floors.
- **The canvas widens.** From the press until the hand-off, the canvas covers the whole screen instead of its `box` (`widenCamera`: the same camera, the same screen px), so carried paper is never cut off. Its DPR is capped so that it stays under about 4.5 M device px.
- **The callbacks.** `onTear` comes at the rip. `onFold` and `onFolded` come only after the let-go, once landed: when the pile sleeps, or at most 2.2 s later. (Since section 42 the let-go paper can be taken again, falling or lying on the floor; the callbacks still come once.) `collect()`, the computer's timer and reduced motion are unchanged.
- **The hold ends safely.** It ends, and the paper falls and is handed off as usual, on any of these: pointer up, pointer cancel, a second finger on the same paper (a touch elsewhere is left alone, for the other player), the page hidden, window blur, a mouse button released outside the window, `collect()`, or a `layout()` that changes the placement. The same `layout()` again does not end it. `clear()` and `dispose()` mid-hold remove the paper at once, and nothing fires afterwards.
- **Additions to the API.**
  - `strip.holding`.
  - `print(..., { onRustle(strength 0..1) })`: the hand moving the paper, at most every 110 ms, for a paper-rustle sound. Not wired in the booth yet.
  - `sim.hold()`, `sim.pick(o, d)`, and `sim.holding`, `held`, `holdPoint`, `dormant`.
  - `widenCamera(cam, box, W, H)`.

## 39. The glide in Skee Ball, and no ticket pile (the owner, 2026-12-16)

The owner, after playing the 38 build on an iPhone: Pop-A-Shot's move from play to the tickets is
"a perfect transition"; Skee Ball's "does not look believable" and should do the same. And "remove
the concept of having a stack of tickets that go from game to game. We can keep the quantity of them
in the bottom right but remove the stack and just have the tickets coming out for that game."
Asked, the owner chose: a 3D machine for the glide only (play stays as it is); the strip falls and
stays on the floor; the count shows in the lobby and at the payout, not during play.

Two workers on disjoint files: **S** owns `games/alley/` (and `dev/alley-*`, the alley tools and
CONTRACT-alley.md); **P** owns `tickets/`, `dev/tickets.html`, `dev/paper*.html`, `dev/stack3d.html`,
the tickets, paper and stack tools, and the one stack helper in `games/cornhole/play.js`. Neither
edits the other's files; the seam is the strip API below. The lead keeps `main.js`, `lobby.js`,
`index.html`, this file and the README.

### 39.1 Skee Ball's ending is a camera glide over a real 3D machine (worker S)

Play does not change: the same 2D picture, input, rules and sounds. At game over the picture becomes
the top of a real 3D cabinet and the camera glides, in one continuous move of about 1.4 s (ease in
and out, as `games/hoops/play.js` does with `glideCamera`), from straight above the lane down to the
machine's front. Play again, or a restart from the other iPad, glides back up. Reduced motion: a cut.

1. **It starts as the picture.** The first 3D frame is the 2D picture, pixel for pixel in the
   machine's rectangle, so the swap from the 2D canvas to the WebGL canvas cannot be seen. The way
   to get there: the game's last frame becomes a texture **projected from the play camera** onto a
   relief model of the machine (lane bed, raised side rails, the ball hop, the target board tilted up
   at its real angle with its rings and nets, the hood and score glass, the ball return). From the
   play camera every surface shows exactly what the picture showed; as the camera leaves, the relief
   has real parallax. Faces the play camera could not see (the outer sides, the front) are painted
   materials of their own. A flat textured top is the fallback if the relief cannot be made clean.
2. **It ends as the front the owner already likes** (33.5): the yellow lip, the red enamel face
   with the result window, Leave and the steel blocks, the ticket door and Play again, the kick
   plate, the arcade carpet with its worn patch, the dark room. Now textured 3D geometry, weathered
   with `view.js`'s own painters (no copies), lit like the lane, with the lane and target board
   receding above the lip. The words in the window and on the buttons are painted textures; real
   `<button>`s sit invisible over the 3D ones for touch, keyboard and VoiceOver, as
   `games/hoops/result.js` does. Nothing fades in: everything on the front is there in 3D for the
   whole glide.
3. **The tickets** come from the dispenser in the front as 3D paper (`strip.layout`, as
   `games/hoops/play.js` uses it; `setFloor` and the 2D cabinet layers of 33.5 and 35 go), printing
   when the camera arrives.
4. Hand-written WebGL2 on `gl/kit.js`, no libraries, no build. No draw calls once the front has
   settled and the paper sleeps. Works at 820 × 1180, on a tall phone (38.2), and on each of two
   iPads (each shows its own half of the machine in play; the front is the whole machine on each).
   Where WebGL2 is missing, today's CSS tip stays as the fallback.

### 39.2 No ticket pile; the count stays (worker P)

1. **The corner is a count only.** `stack.js` keeps the brass tag with the number (and its tap
   sheet, name and "them" line); the pile, the bricks, their 3D scene (`paper/stack3d.js`), the 2D
   fallback art and the remembered paper runs (`recRoom.tickets.runs.v1`) go, with their dev page
   and test. The tag keeps its corners and its 44 px touch target, and never takes a touch meant
   for a game. Shown as in 38.1: lobby lists, and in a game only while a strip is out.
2. **The strip stays on the floor.** After the let-go (38.5), or a tear without a hold, the
   computer's own tear, `collect()` or reduced motion, the paper falls and lies where it lands, in
   front of the machine or the card, asleep, until `clear()` (Play again, leaving), which takes it
   away. Until then the player can pick it up by an end and push it about (section 42). No fold into a block, no flight, no clone. The count goes up once, with the landing sound,
   when the paper has landed (`onFolded` keeps its name and its place in the order of callbacks, and
   now means "landed"; it is called with `{ count }` and no rect or clone). The paper that lies
   there must be cheap: dormant, no draw calls, and the canvas goes back from full screen to a box
   that still holds all of it.
3. **The API the games use does not change**: `booth.strip(who, { title, paper, kind })`,
   `print`, `clear`, `dispose`, `collect`, `layout`, `label`, `receipt`, `count`, `setPlaying`,
   `setPlayers`, `whoOf`, `show`. `setFloor` stays until S has stopped calling it (the lead removes
   it after).

### 39.3 No new game until the other player has their tickets (booth: worker P; Skee Ball: worker S; the other games and `main.js`: the lead)

The owner: "don't allow player to play a new game and press the leave or play again until the other
player has removed their tickets." A result's Play again and Leave / Change game are locked while
another player's tickets are still on a strip (printing, or printed and not torn off):

| players | locked while |
|---|---|
| one | never |
| computer | the computer's strip is not torn (it tears itself 1.2 s after it has printed) |
| pass and play | either strip is not torn |
| two iPads | the other iPad says its strip is not torn |

A strip of no tickets locks nothing. "Torn" is the rip (`onTear`), not the landing.

**The booth (P).**
- `booth.out`: true while a strip of `'me'` on this device has tickets printing or printed and not torn.
  The `onMine` listeners are also called when it changes (`main.js` sends it to the other iPad).
- `booth.setThemOut(on)`: what the other iPad said (`true` / `false`; `null`: gone, forget it).
- Two iPads: from this device's own `print()` the booth also holds the lock for up to 3 s, until the
  other iPad's first word arrives, so there is no gap in which a button works. It lets go at once on
  `setThemOut(false)` that follows a `true`, on `setThemOut(null)`, and after the 3 s with no word.
- `booth.locked` (boolean) and `booth.onLock((locked, why) => {})` → an unsubscribe function; `why` is
  `'them'` (the other iPad), `'strips'` (a strip on this device) or `null`. Called on every change.
  `clear()`/`dispose()` of a strip, `setPlayers` and `resetSession` let go of what they held.

**The link (lead).** `tix` messages carry `out: booth.out` beside `n`; a `tix` without `out` reads as
false; the other iPad leaving is `setThemOut(null)`.

**The results (S for Skee Ball, the lead for the rest).** While `locked`, Play again and Leave /
Change game are disabled (`disabled` and `aria-disabled`, drawn dim; on a 3D front the button's lamp
is off and its texture dim) and a line says why: `'them'`: "Waiting for the other player to take
their tickets"; `'strips'`: pass and play "Tear off both strips to go on", computer "The computer is
taking its tickets". The corner menu still leaves a game at any time: that is the way out if the
other player has walked off. A restart that arrives from the other iPad is obeyed as before.

## 40. Room for the paper to hang (the owner, 2026-12-16)

The owner: "make the ticket dispenser high enough and the ground low enough so the tickets have
space to hang and come out before they hit the ground", on every payout screen of every game.

**The rule for any payout screen, new or changed.** The slot sits high and the floor low: a typical
strip (8 tickets) hangs with most of its length clear before it reaches the floor, and a short one
(3) hangs completely clear with air beneath it. The measure is **tickets of room**: the distance
from the slot to the floor divided by one ticket's length, which is 2.16 times the paper's width
(`strip3d.js` ties the paper's width to `slot.w`). Zooming a machine front adds no tickets of room:
only a higher slot, a lower floor, a taller front or smaller paper does. Targets: at least 3 tickets
of room on an iPad upright (820 by 1180) and about 2.5 on a phone (390 by 844); result cards, which
hang their paper to the screen's edge, at least 4.

**As built** (measured in headless Chrome, 8 tickets; "room" is slot to floor):

| Screen | 820 by 1180 | 390 by 844 | How |
|---|---|---|---|
| Darts, bowling, cornhole result cards | 4.1 to 5.2 tickets | 2.4 to 4.2 | the card's top padding is the safe area plus 2.5vh (was 8vh), also for the turned card; on a narrow screen the card is snugger and the slot 54 px wide |
| Shuffleboard's card (`hud.css`) | 4.7 to 4.9 | 3.5 | the same |
| Skee Ball in 3D (`games/skee3d/front.js`) | 3.0 (was 0.8) | 3.0 | a taller cabinet (`FRONT.z0` -1.35), the lip higher on the screen, the floor's cap 88%, `PAPER_SCALE` 0.75 |
| The hoops machine (`games/hoops/front.js`) | 3.0 (was 2.0) | 2.6 | the dispenser 0.055 m higher on the face, `FLOOR_AT` 0.87, `TOP_AT` 0.03, `PAPER_SCALE` 0.75 |
| Classic Skee Ball (`games/alley/`) | 3.1 (was 1.7): slot 48.8%, floor 87.3% | 3.1 (was 1.7): slot 38.8%, floor 65.1% | a taller cabinet (`FACE.hc` and `machineDims` 1.5 widths, was 1.2; the kick plate moved to the foot), `frontState` `lipAt` 0.15 and `floorAt` 0.84, `PAPER_SCALE` 0.75 in `glide.js`. Two iPads: computed, not measured |

Bowling's two-player card on a phone (2.4) is held down by its tall scoresheet. Not measured on
screen: cornhole pass and play (the same card code as darts and bowling), two-iPad shuffleboard
(computed), the hoops machine's phone payout (numbers from the logged layout calls).

## 41. Pucks turn (the owner, 2026-12-16; changes section 3)

The owner: the first-person table's pucks and physics looked fake. A real weight turns as it
slides, so the sim now carries a spin. It is a passenger: nothing that decides where a puck goes
reads it, so the game, the computer player and every earlier test play to the last bit as before
(`tools/recroom-spin-test.mjs` runs the same shots with the spin wiped every step and compares).

- **A puck** is `{ id, owner, x, y, vx, vy, st, fallS, a, w }`: `a` its angle in radians (positive
  turns +x toward +y, clockwise as the players see the table), `w` its spin in rad/s.
- **`spawnAngle(id)`** (exported) is the angle a puck starts at. `main.js` hands it to the
  first-person view for the waiting puck (`frame.handSpin`), so the puck does not jump on release.
- **A flick** with a sideways share starts the spin: `w = SPIN_FLICK * vx / r` (0.5), capped at
  `SPIN_MAX` (16 rad/s). A straight shot does not turn.
- **Sliding:** the spin fades by the same factor as the speed each step (a disc that slides and
  spins stops both at once). At rest `w` is 0. A falling puck's spin fades with its speed.
- **A hit:** the rims rub. With `u` the speed b's rim slides past a's along the tangent, both pucks
  gain `2 f / r` of spin, `f = u / 4` held within `SPIN_GRIP` (0.12) of the hit's impulse. A dead
  centre hit gives none. The linear part of the hit is untouched.
- **State:** `getState()` rows are ten long, `[..., fallS, a, w]`. `setState` still takes rows
  eight long (the computer player's scratch tables): such a puck lies at `spawnAngle(id)`, at rest.
- **What draws it:** only the first-person view (`games/shuffleboard/view3d.js`). The overhead
  view's pucks are lit sprites and stay as they are.
- `main.js` also hands the first-person view `frame.round` and `frame.shots`, so it can keep fallen
  pucks lying in the gutter until the round starts over (CONTRACT-shuffle3d.md).

## 42. Pick up the torn tickets again (the owner, 2026-12-19; changes 38.5 and 39.2)

The owner: "I want to allow the user to pick up the tickets after they hit the ground after the rip
them off. Before they change game or play gain let them pick up the ends of the tickets and push
them around if it's not the ends."

**What the player can do.** From the moment torn paper leaves the hand (falling or lying on the
floor) until `clear()` or `dispose()`, a finger on it takes it again, as often as the player likes.

- **An end lifts it.** A finger on the end ticket of a run (within one ticket of a free end), or
  anywhere on a run of one or two tickets, or on paper still falling (faster than 0.2 m/s), takes
  hold as after the rip (38.5): the point under the finger follows it anywhere on the screen, the
  rest hangs and trails, the folds lying on the floor open as they are lifted, and let go it falls
  and lies where it lands. A run is one piece of paper: a strip torn into several runs gives each
  run its own two ends.
- **Anywhere else pushes it.** The paper under the fingertip slides over the floor with the finger
  (the horizontal plane through the point it went down on, kept between the cabinet face and the
  glass) and drags and shoves the rest; paper against paper still works, so the pleats bunch and
  slide. It is never lifted: the pushed point keeps its own height, pressed down a little
  (`pushPress` 2 g), and never rises more than 2 mm above the lowest it has been (`pushRise`), so a
  fingertip does not ride up over the paper ahead. Let go, it stays where it was pushed (the most
  it slides on is `pushThrow` 0.25 m/s). A pleat pressed flat may pop up again by a centimetre or so
  when the finger lifts, as real fanfold does.
- **Lifted below the floor line.** When a lifting finger comes nearer the viewer than the paper (the
  upright plane it moves in would put the paper under the floor), the paper is drawn along just
  above the floor to under the finger, and the plane moves with it. This also applies to the hold
  after the rip.
- A touch on bare floor beside the paper is not taken (left out: it would take touches meant for
  the game).

**Buttons always win.** A pointerdown whose target is, or is inside, a control is never taken by
the paper, even with paper lying over it or carried over it: `button`, `a[href]`, form fields,
`label`, `summary`, the roles button, link, menuitem, tab, checkbox, radio, switch and slider, a
`tabindex` other than -1, and anything inside the shell's `#menu`, `#confirm` and `#options`. The
same holds for a second finger while the paper is held: on a control it is the control's and the
hold goes on; on the same paper it ends the hold as in 38.5. A touch that is not on paper behaves as
before. (The hanging strip before the rip is unchanged: a press on it is still taken, as in 35.3.)

**Unchanged.** `onTear`, `onFold` and `onFolded` fire once each, at the first landing; picking up
again fires none of them, and `folded`, `count`, `torn` and the booth's count keep their meaning.
The stub left in the slot is not taken. A landed run is never torn apart (no tear reaches a run
that is off the machine). The lock of 39.3 is untouched. `clear()` and `dispose()` in the middle of
a pick-up or push remove the paper at once and nothing fires afterwards. Reduced motion and the
no-WebGL fallback: no pick-up. Nothing goes over the link: each iPad's paper is its own.

**Cost.** Lying still the paper is dormant: no sim steps, no draw calls. A touch wakes it; it sleeps
again when it settles (or at most `FREEZE_MAX_S` 6 s after the let-go). While a finger is on it the
canvas covers the whole screen, as for the hold, and afterwards goes back to a box that holds all
the paper. Measured in Chrome on a Mac (not an iPad), 60 tickets: about 3.5 to 4.3 ms of simulation
a frame while pushing or lifting (95th percentile under 5 ms), the same as the hold after the rip.

**API additions.** `sim.hold({ push: true })` and `sim.pushing`; the strip keeps its API.
`window.__paperStrips` (a Set of the live strips) is there for checks in the browser, like `__rr`.

## 43. Shuffleboard scoring: Difference and Table rules (the owner, 2026-12-19)

The owner played it and said "I expect difference - meaning if I get two points and they get three points
then at the end of the round, they should get one point". Asked, they chose Difference as the rule, then
asked that the player be able to choose the rule in settings.

Shuffleboard can be played under two scoring rules. The setting is named **Scoring**; its values are
**Difference** (the default, for everyone) and **Table rules**.

**The rules** (`games/shuffleboard/rules.js`)

```js
export const RULES = ['difference', 'table'];
export const DEFAULT_RULE = 'difference';
export const RULE_NAMES = { difference: 'Difference', table: 'Table rules' };
export const cleanRule = (v, fallback = DEFAULT_RULE) => ...;   // v if it is a rule, else fallback
export function scoreRound(geo, pucks, rule = DEFAULT_RULE) -> result
export function createMatch({ target = 15, firstSeat = 0, rule = 'difference' } = {}) -> match
```

- **Difference.** Every puck worth something (`puckValue` 1, 2, 3, hanger 4; 0 short of the far foul line
  or fallen) counts for its owner. Each side adds up its pucks. The side with more scores the
  difference. Equal totals: nobody scores. Example: 2 against 3 gives the second player 1.
- **Table rules.** The original rule, unchanged in every detail (section 13): only the player with the
  deepest puck scores, one value for each puck of theirs that lies deeper than the other player's deepest
  puck; two deepest pucks within 0.5 px are level and nobody scores.
- Everything else is the same under both: four pucks each, alternate shots, the match targets, and
  who shoots first in the next round (the round's winner; the same seat when nobody scored).

`scoreRound` result, both rules:

```js
{
  rule: 'difference' | 'table',        // the rule that made it
  winner: 0 | 1 | null,
  points: number,                      // 0 when winner is null
  counted: [{ id, value, owner }],     // deepest first. Table rules: the winner's pucks that scored.
                                       // Difference: every puck worth something, both sides (also when the totals are equal)
  cutY: number | null,                 // Table rules only (see section 13). Always null under Difference: no cut line is drawn
  totals: [number, number],            // Difference: each side's sum. Table rules: the winner's points in the winner's slot, 0 in the other
}
```

`match` gains `rule` (`'difference'` | `'table'`). `getState()` includes `rule`; `setState(s)` takes it, and a
state with no `rule` is read as `'table'` (it came from a game scored by the table). `reset({ firstSeat, target, rule })`
keeps the rule unless `rule` is given, so a new match is played under the same rule. `endRound(result)` is
unchanged.

**The choice**

- Set-up screen (`index.html` `#setup-scoring`, label "Scoring", buttons `data-scoring="difference"` and
  `data-scoring="table"`, texts "Difference" and "Table rules"). Shown for shuffleboard only (hidden with the
  First to row for every other game). Saved as `settings.scoring` in the lobby settings
  (`recRoom.settings.v1`), `'difference'` unless it is exactly `'table'`; a missing value (every iPad that
  has played before) is Difference. Handed on like the target: `session.scoring`, and `choice.scoring` in the
  room's start (`onPick`), cleaned by `cleanChoice` in `main.js` (`cleanRule`).
- In-game menu: one button `#m-scoring`, shown only for shuffleboard (the table, not a runner), reading
  "Scoring: Difference" or "Scoring: Table rules"; a press switches to the other rule.
- Two iPads: the host is the authority. Either iPad may change it. The guest only asks (`table.setRule`
  sends `rule`), the host applies it and tells the guest. Both always play under the same rule. A change
  in the middle of a game does not restart it and does not touch points already given: it applies from the
  next count (a round summary already on screen keeps the rule it was scored under). Both iPads show one
  short toast, "Scoring: Difference" or "Scoring: Table rules" (about 2.5 s). A change is also saved to
  the lobby settings on both iPads (a guest remembers the host's choice, as it does the view).
- A guest that reloads or rejoins gets the rule with the rest of the game's state (`match.rule` in `state`).

**Messages** (section 18 table; `table.js`)

| Message | From | Fields | Meaning |
|---|---|---|---|
| `rule` | guest -> host | `v: 'difference' \| 'table'` | the guest asks for this rule |
| `rule` | host -> guest | `v: 'difference' \| 'table'` | the rule in force now (the answer to an ask, or the host's own change) |

`state` and `settled` carry the rule inside `match` (`match.getState().rule`) as before. A guest holds a
`settled` until its own sim stops; a `rule` that arrives meanwhile also rewrites the rule inside that held
`settled`, so an older message never puts the old rule back. A guest with no link to the host cannot ask:
it gets the notice "Not connected to the other iPad yet." Asking for the rule already in force does nothing.

`createTable({ ..., rule })` takes the starting rule (a guest's is replaced by the host's state).
`table.rule` (getter), `table.setRule(v)` -> true when this device changed it or sent the ask.
Event `rule` `{ rule, local }`: the rule changed on this device (`local` true on the host that changed it).

**What the player reads** (`main.js` `summaryText`, built on each iPad for its own reader; the labels are the
HUD's: "You" / "Them" on two iPads, "You" / "Computer" against the computer, "Player 1" / "Player 2" on one iPad
with two players)

- Table rules: unchanged: "+3 You", "+2 Them", "No score".
- Difference: "{reader} {n}, {other} {n}: +{points} {winner}". Examples: "You 3, Them 2: +1 You",
  "You 3, Computer 5: +2 Computer", on two iPads the other iPad reads "You 2, Them 3: +1 Them". Equal totals
  (not 0): "3 each: no score". Nothing counted on either side: "No score". One iPad, two players (labels end in
  a digit): "Player 1 has 3, Player 2 has 2: +1 Player 1".
- The line shrinks to fit the screen's width when it is long (`hud.js` `fitLine`).
- On the board at the count: under Difference every counting puck (both sides) shows its value label and no
  cut line is drawn; under Table rules exactly as before. Both views.

**Tickets.** `main.js` counts hangers for the payout from the round's counted pucks: under Table rules the
winner's counted 4s, as before; under Difference each side's own counted 4s (`counted[i].owner`).
The payout file `tickets/` was left unchanged. With Difference the points scored are the differences, so a
match still ends at the target, but matches take about 45 to 50 percent more rounds (numbers in the
report); "1 ticket per point you scored" therefore pays about the same per match, and a hanger now pays
for the side that loses the round too.

**The computer** (`bot.js`): `chooseShot` reads `match.rule` from the match state it is given and values
every position through `scoreRound(geo, pucks, rule)`; a state with no rule is Table rules. Nothing else changed.

**Tests:** `tools/recroom-shuffle-rules-test.mjs` (both rules, the old function as a reference copy, the match),
`recroom-table-test.mjs` scenario 17 (the messages), `recroom-bot-test.mjs` (behaviour under both rules).

## 44. The start screen in Two tone (the owner, 2026-12-20; changes sections 30 and 31's Home)

The owner picked option C of the start screen mock (`public/recroom/dev/start-mock/`, Two tone,
Tiles) and said "ship option C". On the design they had said: "make the two ipads a bit smaller.
And use the lighter green color for both buttons. Use the white outline circle and white chevron
on both options and move them down to the vertical middle of the container (like the mobile
version)." The mock stays as the reference: at 820x1180, 390x844 and 1180x820 the real Home
draws the same pixels as `index.html?layout=tiles&design=2&opt=c`.

**Files.** `start.css` (the look; every class starts with `st-`, because dev pages load
`style.css` and `hud.css` too) and `start.js` (the device words, the tile drawings and the
switch between looks). `lobby.js` imports `start.js`; both files are in `sw.js` `CORE`.
`start-boot.js` is its own module script in `index.html`, ahead of `main.js`, and calls
`initStart()` as soon as the page is parsed, so the tile drawings and the device's words do not
wait for the games' code; the lobby calls `initStart()` again, which is safe. The page's
`theme-color` starts as `#0b2a20` for the same reason.

**Sizes.** The mock sized everything from the root font size. The page's root size is not
changed: the same base size is `--b` on `#lobby`, `clamp(14px, calc(.78vw + .82vh + 2px), 22px)`
(big iPads upright `clamp(17px, calc(1.1vw + .9vh), 24px)`, tall phones `16.5px`), and every
length in `start.css` is a multiple of it. A big iPad on its side (1366x1024) keeps less room
under the tiles so it fits. A page that cannot fit (a phone on its side) scrolls.

**The look per screen.** `showScreen` calls `startMode(name)`:

- Home and Who's playing: `#lobby.st-start`. The lobby loses its padding and the walnut; the
  page is cream `#f6ebd0` and full width. A bottle green band `#0b2a20` runs edge to edge at the
  top (`header.st-band`): REC in cream, ROOM in gold, the tagline in spaced caps, and three stripes
  (red `#e0472d`, orange `#f58a2a`, gold `#ffb62e`) closing it. The band's top padding includes
  `env(safe-area-inset-top)` and the page's bottom leaves room for `env(safe-area-inset-bottom)`.
  The brass sign is hidden. `#lobby-message` sits between the band and the question, ink on a
  darker cream with a red edge.
- The pairing screen: `#lobby.st-pair`. The walnut becomes flat `#0b2a20` and the brass sign
  becomes the small lockup (`div.st-small`: REC ROOM with three short stripes under it). The
  pairing screen's markup and colours are otherwise as before; they read well on the green.
- Every other screen (games, set-up, the 3D menu looks, the games): no class, exactly as before.
- `meta[name="theme-color"]` is `#0b2a20` on those three screens and walnut `#2b1810` otherwise,
  and while a game is up (`hideLobby` calls `startMode(null)`).

**Home** (`#screen-home`). The question "How do you want to play?" (`#ways-label`), two tiles
(`button.st-key`) in the lighter green `#1f5543` with a hard dark edge `#04150f` under them like
an arcade key, and the Sound pill `#btn-sound` (`.st-pill`, text and `aria-pressed` set by
`lobby.js` as before).

- `#way-duo`: a drawing of two devices end to end on their sides with a cream disc with a red ring
  on the seam, "Two iPads", "End to end, one long table.", and a gold "Recommended" tag with a red
  star on the tile's top edge. Starts pairing, as before. Since later the same day (the owner:
  "lets have the puck animate across both ipads") the disc is slid from one screen across the seam
  to the far end of the other, rests, and is slid back: `.st-run` in `start.css`, a 4.6 s loop, the
  distance set by `iconTwo()` as `--st-run`. With reduced motion it rests on the seam as before.
  Only this drawing moves.
- `#way-single` (new): one upright device with the disc, "One iPad", "On your own, or pass it."
  Opens Who's playing.
- Both: an outline circle with a chevron at the vertical middle of the right edge.
- On a phone (560 px wide or less) the tiles become two full-width rows: drawing at the left,
  text in the middle, arrow at the right; the tag sits on the row's top edge at the left.

**Who's playing** (`#screen-who`, new; `showScreen('who')`). The same page as Home with other
words, so nothing jumps: band, question "Who's playing?" (`#who-label`), two tiles of the same
style and size, no tag.

- `#way-one`: "Just me", "High score, or play the computer." Drawing: one device on its side with
  the disc, and a player mark (head and shoulders, in the device outline's colour) at its left
  end. `choosePick('one')`, as before.
- `#way-pass`: "Two of us", "Pass and play, one at each end." The same device with a player mark
  at each end. `choosePick('pass')`, as before.
- Where Home has Sound, a Back pill `#btn-who-back` returns to Home.
- The games screen's Back goes to Who's playing for these two ways (`gamesBack`), and to Home for
  anything else. The two iPads' room keeps Leave table.
- `main.js` `lobbyScreen('who')` acts as Home does (no ticket stacks, no other device's tally)
  but never starts tonight's tally afresh; only Home does.

**Words that name the device** (`start.js` `detectDevice`, `WORDS`). iPhone and iPod: iPhone.
iPad, and a Mac that reports touch: iPad. Android: phone when the browser says Mobile, else
tablet. Anything else: computer. `?device=ipad|iphone|phone|tablet|computer` forces one, for
testing.

| Device | Tiles | Tagline | This one / the other |
|---|---|---|---|
| iPad | Two iPads / One iPad | A games room for two iPads | This iPad / the other iPad |
| iPhone | Two iPhones / One iPhone | A games room for two iPhones | This iPhone / the other iPhone |
| Android phone | Two phones / One phone | A games room for two phones | This phone / the other phone |
| Android tablet | Two tablets / One tablet | A games room for two tablets | This tablet / the other tablet |
| Computer | Two iPads or iPhones / This screen | A games room for two iPads | This screen / the other screen |

They are used for the tagline (the band's and the brass sign's), both Home tiles, the pairing
screen's title, "This iPad", the list's label, the backup notes, the code field's label, its
status lines and hints (`say` in `start.js`: "Looking for the other iPhone…", "Open Rec Room on it
and tap Two iPhones. Lay them flat, top edge to top edge.") and its errors. The drawings follow
the device too: a phone gets a shorter phone shape. `PICKS` and `WAYS` in `lobby.js` are only
shown (the games and set-up titles, the menu looks' title), so they name the device as well
("One iPhone, on your own").

**Left alone.** How pairing works and its markup (only words changed), the games screen, the
set-up screen (its "Start on both iPads" and its note still say iPads), the menu looks, the
games and their menus, and the messages `main.js` shows (such as "The other iPad left"). The old
way-card rules are gone from `style.css`; nothing else used them. `dev/alley-front-options.html`
now reaches Skee Ball by `#way-single`, then `#way-one`.

## 45. A page that recovers when a file does not load (the owner, 2026-12-20)

Seen on the live site in the minute after a deploy: one game module answered 503. `main.js`
imports every game statically, so one failed file means none of the code runs, and the start
screen sits there with buttons that do nothing. The owner said "yes fix it". Two layers:

**`sw.js`.** Still network first. An answer with a server error (500 to 599) is asked for once
more after `HOST_RETRY_MS` (600 ms); if it fails again the stored copy answers, and only when
there is none does the error go to the page. Errors are never stored.

**`load-guard.js`.** A plain script (`defer`, in the head, so it runs ahead of the module
scripts and does not depend on them; in `sw.js` `CORE`). It listens on `main.js`'s script
element, `#main-module`:

1. On `error` it waits 1.2 s and asks again with `import()`, without leaving the page.
2. If that fails it reloads the page, at most twice within a minute. The count is
   `sessionStorage` key `recRoom.loadRetry` (`{ n, at }`); if the count cannot be kept it does
   not reload by itself.
3. After that it writes "Rec Room did not finish loading. Check the connection, then try
   again." into `#lobby-message` with a Try again button (`.st-pill.load-again`) that reloads.
4. On `load`, or when the second ask works, it clears the count.

It does not cover the two files loaded on demand later (shuffleboard's first-person view, 3D
Skee Ball's play module); those are as they were.

## 46. Air Hockey comes into the shell (the owner, 2026-12-20)

The owner: "Start air hockey". And of the game itself: "I expect no changes to the game play,
physics, etc from the existing air hockey as its being brought in to rec room". This section is
only what the shell (`lobby.js`, `main.js`, `index.html`, `tickets/`) does to carry a seventh game,
id `airhockey`, whose code is `games/airhockey/play.js` (`createPlay(o)`, the same runner
interface as the others; the engine files in its `core/` are checked against the standalone's by
`tools/airhockey-core-check.mjs`).

1. **A card and the room.** `GAMES` ends with `'airhockey'`; the card (last, a table seen from
   above with two mallets and a puck) is "Air Hockey", "Mallets, a puck and a fast table". It is
   offered in all three ways (two iPads, one device, pass and play), so the 3D games menu's table
   (`menu/room7.js`) stops saying "Coming soon" and can be picked. `menu/looks.js` `ACCENTS.airhockey`
   is `#39b7e6`. On a landscape tablet the plain cards screen is four columns wide (it was six).
2. **Settings** (their own, not `target` or `level`): `ahTarget` 5, 7 or 11 (default 7);
   `ahLevel` `'easy' | 'medium' | 'hard' | 'impossible'` (default `'medium'`); `ahMode`, one of the
   eleven modes (default `'classic'`, see 9). All three are clamped when loaded. Comeback goals are
   no longer a choice (section 47): `ahComeback` is gone from the settings, and an old saved value is dropped.
3. **Set-up screen.** For Air Hockey the shuffleboard target and scoring rows, the shared level
   row and the solo row are hidden, and these rows show: "Mode" (see 9), "First to" 5 / 7 / 11
   (`#setup-ahtarget`), and, only against the computer, "The computer plays" Easy / Medium / Hard / Impossible
   (`#setup-ahlevel`). There is no high-score mode: "Just me" on one device is the computer.
4. **Session fields.** `makeSession` for Air Hockey: `bot` is `settings.ahLevel` when solo against
   the computer, else null; `pass` is true for two people on one screen; `ah` is
   `{ target, comeback, mode }` with `comeback` always true and `mode` from `settings.ahMode`. `roomChoice` carries the same `ah`.
5. **Two iPads.** `cleanChoice` keeps `ah` cleaned: `target` one of 5, 7, 11 (else 7); `comeback`
   false only when it is exactly `false`; `mode` one of `AH_MODES` (the eleven, else `'classic'`).
   The other iPad's notice reads "Air Hockey, first to 7", and names any other mode: "Air Hockey,
   Bumpers, first to 7" (`AH_MODE_NAMES`, the standalone's names). The host puts
   `ah` into its session; a guest's session has no `ah` (the `game` message names only the
   game), so a guest's runner gets `ah` from the host's `cfg` message (`cfgMsg.ah`), which the
   game's own host side must put there.
6. **Loaded on demand.** As for 3D Skee Ball, the code is fetched the first time it is wanted: as
   soon as Air Hockey is the game being set up, or is picked for the table (host or guest), without
   waiting. `RUNNERS.airhockey` is a stub that calls the loaded module, so every test of
   `RUNNERS[game]` counts Air Hockey before its code has come. `startRunner` fetches first if it
   must, then starts, and on a guest applies the host's state that arrived meanwhile. If the file
   cannot be had: a toast says "Air Hockey could not load. Check the connection and try again.",
   and one iPad goes to the games screen, two iPads back to the room (the way `changeGame` goes).
7. **`startRunner` argument** `ah` is added to the runner's options. No other game starts any
   differently.
8. **Tickets.** `RATES.airhockey = { perGoal: 2, shutout: 5, win: 3 }`, facts
   `{ goals, against, won }` (the table in 32.2); paper `lilac` (`PAPER_OF.airhockey`).
9. **Modes** (the owner, 2026-12-20, the second batch). Eleven of the standalone's sixteen:
   Classic, Bumpers, Bombs, Glitch, Battle, Twin Puck, Moving Goals, Blackout, Shrinking Rink, Turbo
   and Random; Hot Potato, Mines, Ice, Gravity Well and Wind stay out. The set-up screen's "Mode" row
   (`#setup-ahmode-row`, `#setup-ahmode` with `data-ahmode` tiles, see 47) shows for all three ways
   to play, first of Air Hockey's rows. The long line under it that described the chosen mode is gone. Random rotates only among Twin Puck, Moving Goals, Blackout, Shrinking Rink and
   Turbo; Blackout is lit by the mallets and the puck's wall hits, not by the puck. How, and the one
   declared patch to the engine copy, are in CONTRACT-airhockey.md section 13.

## 47. The setup screen in Two tone, with real pictures (the owner, 2026-12-20)

The owner looked at four styles of the set-up screen (`public/recroom/dev/setup-mock/`) and picked
option C, "Real pictures". The mock stays as the reference: at 820x1180 and 390x844 the real
screen matches `index.html?opt=c&game=bowling&way=one` and `?opt=c&game=cornhole&way=one`. What is
on the screen, which rows show for each game and way, the saved settings and the messages to the
other iPad are as before (sections 46 and CONTRACT-scenes); this is the look, plus the pictures.

**Files.** `setup.css` (the look; every class starts with `su-`, every rule is under
`#lobby.st-setup`, so `style.css`'s `.btn`, `.seg`, `.note` and `.field-label` are untouched for the
pause menu and the other overlays). `start.js` `startMode('setup')` puts `st-setup` on `#lobby` and
the green `theme-color`; `start.css` shares its `--st-*` colours with it. `setup-art/` holds the
pictures. `setup.css` and every picture are in `sw.js` `CORE` (a picture row only asks for the
pictures of the game on screen, so one visit would not store them all); the cache name stays
`recroom-v1`, because the worker is network first and a changed `sw.js` installs the new list.

**The page.** The set-up section is `display: contents` inside the lobby's column, so
`#lobby-message` can sit under the band. The page scrolls as one, as in the mock: the band scrolls
away with the rows, and the foot sticks to the bottom of the screen.

- The band (`header.su-band`, bottle green): the Back pill `#btn-setup-back` top left, the small
  lockup top right (REC in cream, ROOM in gold, three thin stripes), the game's name alone in
  `#setup-title`, the way it is played in `#setup-way` (small spaced gold capitals), and three
  full-width stripes closing the band. Its top padding includes `env(safe-area-inset-top)`.
- The page (`#setup-page`, cream): picture rows first in `#setup-pics`, then plain rows in
  `#setup-plain`. Each row (`.su-row`) has a spaced-caps label with a small three-stripe mark.
  First to and Frames are rows (`#setup-target-row`, `#setup-frames-row`); the label and group ids inside them are kept. `refresh()` hides a column
  with no row showing, and gives the page `su-one` when only one column has rows.
- Picture rows (`#setup-look`, `#setup-style`): up to three tiles to a line, also on a phone. A
  tile (`button.su-tile.seg-btn`) is a dark green frame, a 4:3 picture and the name on a band
  under it (`.su-name`). The chosen tile is gold with a dark inset border and a round tick badge
  on its top right corner. The picture's box keeps its shape before the picture comes; a picture
  that fails to load is hidden (`su-broken`) and the dark box and the name stay. Pictures are
  `alt=""`; the tile's name is its text.
- Plain rows: arcade keys (`button.su-key.seg-btn`) in an even grid, as many to a line as the row
  has choices (`--n` on the group), three to a line for darts' Game. Air
  Hockey's four computer levels are two by two on a phone narrower than 431 px, and in the
  right-hand column of the two-column layout (a screen on its side), where its mode tiles take the left. The chosen key is
  gold with a dark inset border and a check mark before its words. The check, the tick and the
  Start button's chevron are drawn by CSS, so `lobby.js` still writes the buttons' words.
- The foot (`footer.su-foot`): three thin stripes on its top edge, and the Start button
  (`#btn-start`, or `#btn-room-start` on two iPads, the same words as before) as a wide red pill
  with a circled chevron at its right end; on two iPads the note "These choices are the ones used
  on both iPads." under it. Its bottom padding includes `env(safe-area-inset-bottom)`.
- `markSeg` is unchanged: the chosen button has `selected` and `aria-pressed="true"`, and the look
  keys off `aria-pressed`.

**The way line** (`WAY_LINE` in `lobby.js`, which replaces `WAYS`):

| Way | Line |
|---|---|
| Two iPads | Two screens, end to end |
| One device, pass and play | Two players, one screen |
| One device, on your own: bowling, darts, cornhole, Pop-A-Shot | On your own |
| One device, on your own: shuffleboard, Air Hockey | Against the computer |

(Skee Ball on one device has no set-up screen, as before.)

**Sizes.** `--b` as in the mock: `clamp(14px, calc(.78vw + .82vh + 2px), 22px)`; big iPads upright
`clamp(17px, calc(1.05vw + .85vh), 23px)` with the tiles held to 33 `--b`; phones 560 px wide or
less `15px`. Landscape 700 px wide and wider (an iPad on its side, and a phone on its side; the
mock started at 900): pictures in the left column, plain rows in the right, or one centred column
when there is one kind of row. Screens 500 px tall or less get a smaller band and foot. The sides
include `env(safe-area-inset-left/right)`. No size scrolls sideways.

**The ticket tag.** `main.js` shows the ticket tag (`tickets/stack.js`, bottom right) on this
screen. On an iPad and on a phone on its side it sits in the foot beside the Start button. On a
screen 600 px wide or less, upright, the Start button would fill the foot, so the button stops
short (38 px, or 68 px when the other iPad's count shows under the tag) and the tag sits in the
foot on its right, lifted to the button's middle (`--su-foot-h`, the foot's height, kept on the
root element by `lobby.js`). It never lies over a row. Its line for the other iPad's count takes
the page's dark green.

**Simpler settings (the owner, 2026-12-21).** The picture rows have two labels only, **Scene** and
**View** (`SCENES[g].label`, `STYLES[g].label`; the pause menu's `#m-look-label` and `#m-machine-label`
read the same). The View names (`STYLES[g].names`; the saved numbers keep their meaning, so nothing
saved is migrated): shuffleboard, Skee Ball, bowling and darts Overhead / First person; cornhole
Near / Far; Pop-A-Shot Close up / First person. The pause menu's two buttons for Skee Ball read
Overhead (`data-machine="classic"`) and First person (`data-machine="3d"`). The scene names do not change.

- **Captions.** A View tile has a short line under its name (`span.su-cap`, from `caps` beside
  `names` and `art`): From above; Down the table / Down the lane / Standing at the machine / From behind
  the dart / A short throw, A long throw / The hoop fills the screen, Standing at the rail. A Scene
  tile has none. The pictures carry no badge.
- **Removed rows**, with the value every game now uses: shuffleboard Scoring (`scoring` is always
  `'difference'`; `games/shuffleboard/rules.js` keeps the Table rules code, no screen offers it);
  darts Finish and Length (x01 is `out: 'straight'`, `legs: 1`; Cricket keeps its Scoring row,
  `#setup-dcricket-row`); cornhole Breeze (`wind` is true for scenes 0 and 1, false for scene 2 and
  for every other game); Air Hockey Comeback goals (`comeback: true`). `sanitize()` no longer keeps
  `scoring`, `dartFinish`, `dartLegs`, `windOut`, `windIn` or `ahComeback`, so an old saved value
  cannot bring a removed option back; the session and the room choice carry the fixed values.
- **The breeze note.** Under cornhole's Scene row only (`#setup-look-note`): "A breeze drifts the
  bags." for Backyard and Beach, "Indoors: no breeze." for Cosmic; it follows the chosen scene.
- **Air Hockey's modes as tiles.** The Mode row is in `#setup-pics`. `#setup-ahmode.su-modes` holds
  one `button.su-key.su-mode.seg-btn[data-ahmode]` for each mode, built by `lobby.js` from
  `AH_MODE_TILES` (name, a few words) and `setup-icons.js` (`MODE_ICONS`, inline SVG, copied from the
  mock's `icons2.js`): an icon, the name and the words, four across when the row is 440 px wide or
  more (a container query), two across below. `markSeg` and the click handler are the same as for
  the other rows, so `settings.ahMode` works as before; the chosen tile is gold with a check mark in
  its top right corner. The words: Classic "Pure air hockey", Bumpers "Bumpers in the middle", Bombs
  "Don't touch the bombs", Glitch "The puck skips about", Battle "Collect items and fire", Twin Puck
  "Two pucks at once", Moving Goals "The goals slide", Blackout "Lights out", Shrinking Rink "The
  walls close in", Turbo "Faster with every hit", Random "A surprise each game".
- **Rows by game.** Shuffleboard: View, First to, The computer plays (alone). Skee Ball (two iPads):
  View. Bowling: Scene, View, Frames, Play and The computer plays (alone). Darts: Scene, View, Game,
  Scoring (Cricket only), Play and The computer plays (alone). Cornhole: Scene (with the note), View,
  Play and The computer plays (alone). Pop-A-Shot: Scene, View. Air Hockey: Mode, First to, The
  computer plays (alone).

**Pictures** (`public/recroom/setup-art/`, 400x300 JPEGs). One file for each picture.
`lobby.js` `SCENES[game].art` and `STYLES[game].art` name them in the order of the names (the scene
names are each game's `tuning.js` `LOOKS`). They do not change with the other row's choice.

| Game | Row | Choices and pictures |
|---|---|---|
| Shuffleboard | View | Overhead `shuffle-overhead`, First person `shuffle-fp` |
| Bowling | Scene | Fifties `bowl-fifties`, Seventies `bowl-seventies`, Cosmic `bowl-cosmic` |
| Bowling | View | Overhead `view-bowl-over`, First person `view-bowl-fp` |
| Darts | Scene | Pub `darts-pub`, Arcade `darts-arcade`, Cosmic `darts-cosmic` |
| Darts | View | Overhead `view-darts-over`, First person `view-darts-fp` |
| Cornhole | Scene | Backyard `scene-corn-backyard`, Beach `scene-corn-beach`, Cosmic `scene-corn-cosmic` |
| Cornhole | View | Near `view-corn-near`, Far `view-corn-far` |
| Pop-A-Shot | Scene | Classic `hoops-classic`, Retro `hoops-retro`, Cosmic `hoops-cosmic` |
| Pop-A-Shot | View | Close up `view-hoops-close`, First person `view-hoops-fp` |
| Skee Ball | View (two iPads only) | Overhead `view-skee-over`, First person `view-skee-fp` |
| Air Hockey | Mode tiles, no pictures | |

**Left alone.** The old set-up rules in `style.css` (`.setup-row`, `.setup-actions`, `#setup-solo
.btn`, `#setup-ahlevel .btn`) no longer match anything on this screen and are left in place.
The mock files are unchanged; `dev/setup-mock/live.html` is a dev driver that opens the real screen in a frame.

## 48. The in-game menu in Two tone (2026-12-22)

The menu behind the round button, the confirm question (`#confirm`) and Match options (`#options`)
wear the look of the set-up screen (section 47). What each control does is unchanged, and every id and
`data-look`, `data-throw`, `data-machine`, `data-view` is as before. Styles are in `menu.css`: every
rule is scoped to those three overlays, every class starts with `mn-`, and the `--st-*` colours are
repeated there (start.css declares them on the lobby only).

**The card.** `.mn-card`, 30em wide at most (upright), never taller than the screen: the band stays and
`#m-body` scrolls.

- **Band:** `#m-title` (the game's name) and `#m-code`: `Table ABCD` when two devices are linked,
  else the set-up screen's way line (`wayLine` in `lobby.js`). Three stripes close it.
- **Body, top to bottom:** Resume (red); Scene (`#m-look`); View (`#m-machine` for Skee Ball,
  `#m-view` for the others); Throw (`#m-throw`, darts); New game or Restart match, Sound, Change
  game, Leave table, two to a line (one left over takes the line); More; the screen-stays-on line.
- **More** (`#m-more`, a button with `aria-expanded`) opens `#m-more-group`: Bounce-outs, Tuning,
  Seam gap, Clear high score. It is closed each time the menu opens. `menu.css` hides the whole row
  when none of the four is offered (with `:has`).
- **Confirm and options:** the same card with the three stripes as a thin top edge and no band.
- **Held sideways** (landscape, 700px wide or more): the body is two halves side by side, so the
  buttons are never below the fold. `.mn-pics` (Scene, View, Throw) is on the left; Resume and
  `.mn-acts` (the buttons, More, the screen line) are on the right, and the card is up to 54em wide.
  `main.js` sets `mn-two` on `#menu` each time it opens when the game has a picture row; a game
  with none (Air Hockey) keeps the one column. Upright, the two wrappers are `display: contents`.

**Words and questions changed with it.**

- The band's way line says `Against the computer` whenever the computer is the other player
  (`session.bot`), which the set-up screen says only for Shuffleboard and Air Hockey.
- A View change that gives up the game under way asks first: Bowling and Cornhole (`VIEW_RESTARTS`)
  and Skee Ball's machine, with "Change the view? A new game starts." A fresh game changes at once.
- New game asks "Start a new game? This one ends." (darts counts down, so no "back to 0").
- The screen line says "The screen will not stay on", with no device named.
- Darts lists Pure flick first in Throw: it is the default (CONTRACT-darts).

**One source for the tiles.** `lobby.js` exports `SCENES`, `STYLES` (names, pictures, captions),
`setTile` and `watchPictures` (which take the class prefix, `su` or `mn`), `gameName` and `wayLine`.
The set-up screen and the menu both use them; there is no second table. Shuffleboard's View tiles
come from `SCENES.shuffleboard`, the other View tiles from `STYLES`. The menu's names still come
from the running game (`play.looks`, `play.styles`), which are the same words. A picture's `src` is
set when the menu is filled for a game.

**Out of scope, unchanged:** the tuning panel (`#tune`), the seam-gap bar (`#calib`) and the games'
own end-of-game cards, which keep `style.css`'s `.overlay .card` and `.btn`.
