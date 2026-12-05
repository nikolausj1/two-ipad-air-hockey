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
