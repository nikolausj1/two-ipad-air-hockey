# Alley roller M1: interface contract

Scope: milestone M1 of `docs/rec-room/PRD-alley-roll.md`: the styled machine
on **one iPad**, with flick, rapid fire, ball physics, scoring and tuning
sliders. No two-iPad play, coin, lever, tickets, sound or saved high score
yet. This file fixes the names and shapes the separately written files share.
If something here is wrong, tell the lead; do not quietly change a shared name.

Rules for everyone:

- Plain ES modules, no build step, no dependencies, no image files, no web
  fonts. Code style as in `public/recroom/*.js` (2-space indent, single
  quotes, semicolons, JSDoc on exports).
- Only touch the files your package lists. Do not edit any shuffleboard file
  (`public/recroom/games/shuffleboard/*`), any Air Hockey file (`public/*.js`,
  `public/index.html`, `public/style.css`, `public/sw.js`, `server.js`), or
  `public/recroom/games/alley/tuning.js` and `name.js` (the lead's; ask for a
  change in your report).
- Do not commit. Do not start dev servers or use a browser. Test with `node`
  only. The lead runs the browser.
- The game's name is never typed: import `NAME` from `games/alley/name.js`.
  Do not use the words "Skee" or "Skee-Ball" anywhere else (since 32.8
  `name.js` itself carries the name), and do not imitate that brand's script
  logo.

Files:

| File | Owner |
|---|---|
| `public/recroom/games/alley/tuning.js`, `name.js` | lead (written) |
| `public/recroom/games/alley/sim.js`, `rules.js`, `tools/recroom-alley-test.mjs` | package A |
| `public/recroom/games/alley/view.js`, `theme.js`, `public/recroom/dev/alley-art.html` (+ `alley-art.js`) | package B |
| `public/recroom/lobby.js`, `index.html`, `style.css` | package C |
| `public/recroom/games/alley/play.js`, `public/recroom/main.js` | lead |

## 1. Frames and units

As in `CONTRACT.md` section 1. Positions are **world pixels** in the **lane
frame**: `x ∈ [0, W]`, `y ∈ [0, L]`, `L = 2H + G`. The roller stands at
`y = L` and rolls toward `y = 0`; "forward" is `-y`. The roller's screen is
`y ∈ [H + G, L]`, the far screen is `y ∈ [0, H]`. On one iPad `G = 0` and the
whole lane is drawn at half size, upright (screen top is `y = 0`).

New here: **height `z`**, px above the flat lane surface, positive up.
A ball's `z` is the height of its **lowest point**. Its centre is at `z + r`.

Tuning speeds and accelerations are in reference px (`H = 1180`). The sim
multiplies every acceleration from tuning by `geo.s` (`H / 1180`) and treats
`stopSpeed` the same way. Velocities passed to `shoot` are world px/s as
given (the caller has already scaled them).

## 2. `games/alley/tuning.js` (lead, written)

```js
export const REF_H = 1180;
export const TUNING;            // defaults, see the file for every key
export const TUNING_META;       // [{ key, label, min, max, step }]
export function sanitizeTuning(obj) -> full tuning object
export function alleyGeometry(cfg, tuning) -> geo
export function boardZ(geo, y) -> height of the board surface at y
export function laneZ(geo, y)  -> height of the lane or ramp surface at y (0 on the flat)
```

`geo`:

| Field | Meaning |
|---|---|
| `W, H, G, L, s, r` | sizes, the physics scale `H / 1180`, the ball radius: `ballRFrac * min(W, H * 820 / 1180)`, so the ring stack stays on the board on a screen shorter than the reference shape |
| `x0, x1` | the cork lane lies between the rails, `x0 <= x <= x1`, from `y = y1` up to the ramp lip |
| `y1` | near end of the lane surface |
| `nearFoulY` | a held ball is released here at the latest |
| `homeX, homeY, holdMinX, holdMaxX, holdMaxY` | same meaning as in shuffleboard's geometry; `flick.js` reads them |
| `rampBaseY, lipY, rampH, rampSlope` | the ramp rises from `z = 0` at `rampBaseY` to `z = rampH` at `lipY` (`lipY < rampBaseY`) |
| `chute` | `{ x, y0, y1, w, step }`: the ball return slot in the right rail. Waiting ball `i` (0 = next) has its centre at `(chute.x, chute.y1 - r - i * chute.step)`. Drawing only. |
| `bx0, bx1, boardY0, boardY1` | the board. Its surface height is `boardZ(geo, y)`: `boardZ0` at `boardY1`, rising by `boardSlope` per px toward `y = 0`. Downhill is `+y`. |
| `troughY` | the strip `troughY <= y <= boardY1` is an open trough worth 0 (it was worth 10 until section 28) |
| `glassY` | the score glass is drawn over `0 <= y <= glassY` (`= boardY0`); the back net stands at `y = boardY0` |
| `lipH, lipT` | height of a ring lip above the board, and its thickness |
| `rings` | seven of `{ id, value, cx, cy, R, hole: { x, y, R } }` in this order: `r10`, `r20`, `c30`, `c40`, `c50`, `c100l`, `c100r` |

Ring layout (superseded by section 28, the horseshoe; kept here as the record of M1): `r10` is the big ring, `r20` sits inside it, `c30` inside
`r20`. `c40` sits just above `r10`, `c50` above that, the two `c100` cups in
the top corners. A ring is a thin circular wall of radius `R` and height
`lipH`. `r10` and `r20` each have a hole at the downhill end of their inside;
a cup's hole fills it.

The region between the ramp lip and the board (`boardY1 < y < lipY`, which
contains the seam) has no floor: a ball that comes down there has fallen in
the trough.

## 3. `games/alley/sim.js` (package A)

Pure and deterministic, exactly as shuffleboard's sim: no DOM, no
`Math.random`, no `Date`, no trig; only `+ - * /` and `Math.sqrt`, in a fixed
order, iterating balls in array order. Read
`public/recroom/games/shuffleboard/sim.js` for the pattern.

```js
export const DT = 1 / 120;
export const DROP_S = 0.35;      // how long a ball is shown falling through a hole
export const SAFETY_S = 10;      // a ball still alive this long after leaving the ramp is awarded the ring it is in
export const ST = { LANE: 1, AIR: 2, BOARD: 3, DROP: 4 };
export function createSim(cfg, tuning) -> sim
```

| Member | Meaning |
|---|---|
| `geo` | `alleyGeometry(cfg, tuning)`, replaced by `setConfig` |
| `balls` | live array of `{ id, x, y, z, vx, vy, vz, st, t, air, hole }`. `t`: seconds in the current state. `air`: seconds since it left the ramp lip (0 before). `hole`: id of the hole it is dropping through (`DROP` only, else `null`). Read only for callers. |
| `nextId` | the id the next `shoot` will give (ids count up from 1) |
| `tick` | integer count of steps |
| `moving` | getter: true while any ball exists |
| `shoot({ x, y, vx, vy })` | adds a `LANE` ball at `z = 0`, returns it. Speed capped at `tuning.maxSpeed * geo.s`. |
| `step()` | advance by `DT`; returns the events of this step (array reused, valid until the next call) |
| `clear()` | remove every ball |
| `getState()` / `setState(s)` | plain JSON holding everything needed to continue identically |
| `setConfig(cfg, tuning)` | new geometry and tuning; balls keep their positions |

Events:

| Event | When |
|---|---|
| `{ type: 'rail', id, speed }` | a rolling ball hit a side rail (`speed`: the speed into the rail) |
| `{ type: 'launch', id, speed }` | it left the ramp lip |
| `{ type: 'land', id, speed, x, y }` | it struck the board from the air (`speed`: along the board's normal). Fired on every bounce above a small threshold. |
| `{ type: 'lip', id, ring, speed }` | it struck the top of a ring lip from the air, or a ring wall while rolling (above a small threshold) |
| `{ type: 'net', id, speed }` | it hit the back net or a side net |
| `{ type: 'hit', a, b, speed }` | two balls collided (closing speed) |
| `{ type: 'score', id, value, hole, safety }` | it went into a hole. `hole` is a ring id or `'trough'`. Fired once per ball, at the moment it enters. `safety` is true only when the 10 second net fired. |
| `{ type: 'gone', id }` | its drop finished and it was removed |
| `{ type: 'back', id }` | it did not clear the ramp and came back to the roller, or stayed stopped on the ramp for half a second; removed, no score |

The model (PRD 7.1). Where this leaves a choice open, make it and note it in
your report.

- **`LANE`**: rolls in 2D on the lane and the ramp, `z = laneZ(geo, y)`.
  Deceleration `rollFriction + rollDrag * speed` along the velocity. Rails at
  `x0 + r` and `x1 - r` reflect `vx` with `railRest`. On the ramp
  (`lipY < y < rampBaseY`) gravity adds `+gravity * rampSlope / (1 + rampSlope²)`
  to `vy` (it slows a ball going up and speeds one coming back). A ball that
  comes to rest on the flat, or rolls back past `nearFoulY` moving toward the
  roller, is removed with `back`. A ball that reaches `lipY` moving forward
  launches: with `n = sqrt(1 + rampSlope²)` and forward speed `f = -vy`, it
  becomes `AIR` with `vy = -f / n`, `vz = f * rampSlope / n`, `vx` unchanged,
  `z = rampH`.
- **`AIR`**: `vz -= gravity * DT`, no drag. Side nets at `bx0 + r` and
  `bx1 - r` (while `y < lipY`) and the back net at `boardY0 + r` reflect with
  `netRest`. Over the board (`boardY0 <= y <= boardY1`):
  - **Lips.** For each ring, the nearest point of its lip-top circle to the
    ball's centre (the point of the circle `R` in the direction of the ball,
    at height `boardZ` there `+ lipH`). If the centre is closer to it than
    `r + lipT / 2`, push the ball out along that line and reflect the velocity
    along it with `lipRest`. This is what makes a ball tip in or kick out
    (A6).
  - **Surface.** When `z <= boardZ(geo, y)`: if the centre is over a hole
    (within `hole.R` of its centre, any ring) or in the trough strip, it drops
    (`score`). Otherwise it bounces off the tilted board: with the unit normal
    `(0, boardSlope, 1) / sqrt(1 + boardSlope²)`, the normal part of the
    velocity is reversed and scaled by `boardRest`, the rest scaled by
    `boardGrip`. When the speed along the normal after a bounce is under a
    small threshold it becomes `BOARD`.
  - Between the lip and the board (`boardY1 < y < lipY`): when `z` falls
    below the board's near-edge height it drops into the trough (`score`,
    `hole: 'trough'`, 10).
  - Back over the lane (`y >= lipY`, rare): when `z <= laneZ` it becomes
    `LANE` again.
- **`BOARD`**: rolls in 2D on the board, `z = boardZ(geo, y)`. Acceleration
  `+gravity * boardSlope / (1 + boardSlope²)` on `vy` (downhill), deceleration
  `boardFriction + boardDrag * speed`. Ring walls are circles: a ball whose
  centre is inside a ring stays inside (`dist <= R - r - lipT / 2`), one
  outside stays outside (`dist >= R + r + lipT / 2`), reflecting with
  `wallRest`. Board sides and back likewise. A ball whose centre comes within
  `0.8 * hole.R` of a hole's centre drops; one that reaches `troughY` drops
  into the trough.
- **`DROP`**: the ball eases to the hole's centre and sinks for `DROP_S`,
  then `gone`. A dropping ball collides with nothing.
- **Ball to ball**: every pair of balls not in `DROP` collides as equal-mass
  spheres in 3D (centres at `z + r`) with `ballRest`; overlap pushed out half
  each. For a `LANE` or `BOARD` ball only the part of the result along its
  surface is kept. A hit wakes nothing special: no ball rests except in
  `DROP`.
- **Sub-step** whenever a ball would move more than `r / 2` in one step.
- **Safety net** (A7): a ball with `air >= SAFETY_S` is given the innermost
  ring containing its centre (or the trough) and dropped, `safety: true`.

### Tuning the defaults

The physics numbers in `tuning.js` are the lead's first guess. Part of
package A is to find defaults that meet these targets on
`{ W: 820, H: 1180, G: 0 }` and still hold with `G: 83`, using a sweep in the
test tool, and to report them (the lead edits `tuning.js`). Straight shots
from `(W / 2, nearFoulY)` with `vx = 0`:

1. Below some speed the ball does not clear the ramp (`back`).
2. As speed rises the result goes 10, 20, 30, 40, 50 in that order, and each
   of 20, 30, 40 and 50 has a band of release speeds at least 120 px/s wide
   in which it is the result.
3. The 30 lands from a release of 1400 to 2000 px/s, with 0.3 to 0.5 s in the
   air and a peak at least `0.6 r` above the ramp lip.
4. The 50 band tops out below 3000 px/s. Faster balls reach the back net.
   `maxSpeed` is about 1.25 times the slowest speed that reaches the back net.
5. A ball set down inside `r10` (not in a hole) drops within 2 s; one that
   comes down from the air there, within 2.5 s.
6. A 100 is possible with an angled or banked shot, and rare: under 8% of a
   grid of fast shots over start `x`, `vx` and `vy`.
7. No shot in a 2000-shot random sweep, including several balls in play at
   once, ends by the safety net.

## 4. `games/alley/rules.js` (package A)

Pure.

```js
export const BALLS = 9;
export function createGame({ balls = BALLS } = {}) -> game
```

| Member | Meaning |
|---|---|
| `balls`, `score`, `played`, `dropped` | nine; the total; balls released and not come back; balls that have scored |
| `left` | getter: `balls - played` (balls still in the chute or hand) |
| `canRoll` | getter: `played < balls` |
| `over` | getter: `dropped === balls` |
| `last` | the value of the last ball scored, or 0 |
| `onRoll()` | `played += 1`; false and no change when `canRoll` is false |
| `onBack()` | `played -= 1` (A5: a ball that did not clear the ramp is not played) |
| `onScore(value)` | `score += value`, `dropped += 1`, `last = value` |
| `reset()` | a new game |
| `getState()` / `setState(s)` | plain JSON |

## 5. `tools/recroom-alley-test.mjs` (package A)

Plain `node`, one line per check, non-zero exit on a failure, in the manner
of `tools/recroom-smoke.mjs`. Covers: geometry sanity (rings inside the
board, no two walls closer than a ball where a ball must pass, holes inside
their rings), each target of section 3, determinism (two sims fed the same
shots at the same ticks stay bit-identical; a `getState` / `setState` round
trip mid-flight continues identically), ball count and score conservation
through `rules.js`, rapid fire with ball-to-ball hits, and a `--sweep` flag
that prints the speed table used for tuning.

## 6. `games/alley/view.js`, `theme.js` (package B)

```js
// theme.js
export const PALETTE = { railYellow, railYellowDark, cork, corkDark, cream, creamDark, ink, board, boardDark,
                         rope, glass, segment, segmentOff, aluminium, steel, lampCream, lampGold };
export const FONT = { marquee, plate, numeral };   // CSS font stacks from fonts an iPad already has
export const WOODS = [ /* nine entries, one per ball: base colour, grain colour, seed, ... */ ];

// view.js
export function createView({ geo, tuning }) -> view
view.setGeo(geo, tuning)
view.dispose()                       // shrink cached canvases to nothing
view.drawBackdrop(ctx, wPx, hPx)     // identity transform, device pixels: the dark room behind the machine
view.draw(ctx, frame)                // lane transform already applied; does not clear or reset the transform
```

```js
frame = {
  balls,          // sim.balls
  hand: null | { id, x, y },   // the ball under the finger; id is the id it will get when rolled
  waiting,        // balls still in the chute (not counting the one in hand); ball i is wood (firstId + i)
  firstId,        // id of the nearest waiting ball (sim.nextId, +1 while a ball is in hand)
  score,          // number to show, 0..999 (the caller does the count-up)
  played,         // 0..9
  lamps: { open, winner },     // booleans
  nowMs,
}
```

Ball `id` uses wood `WOODS[(id - 1) % 9]`, so a ball keeps its grain from
chute to hand to lane.

What it draws (PRD section 8, and the photo notes there), seen from above,
under one warm lamp:

- **Cabinet and rails.** Yellow enamel rails either side of the lane with an
  aluminium strip, chipped edges, a red plate on the left rail with our own
  wording, the ball return slot in the right rail (`geo.chute`) with the
  waiting balls in it and a steel cover at the near end.
- **Lane.** Red cork from `y1` to the ramp, worn darker down the middle; the
  near foul line; the ramp shaded so it reads as rising to its lip.
- **The gap** between `lipY` and `boardY1`: a dark drop. On one iPad it is
  short; draw whatever lies there as shadow.
- **Board.** Pale board from `boardY1` to `boardY0`, shaded so it reads as
  tilted, the trough slot along its near edge, the seven rings as raised
  cream lips with a lit side and a shadow side, black numerals on or beside
  each lip (10, 20, 30, 40, 50, 100, 100) readable from the roller's end
  (text "up" is `-y`), dark holes with depth.
- **Nets.** Hemp rope netting along both sides of the board and across the
  back.
- **Score glass** over `0..glassY`: black glass; the name from `name.js` in
  original retro lettering across the top; a three-digit SCORE window and a
  one-digit BALLS PLAYED window in glowing magenta seven-segment digits, with
  unlit segments faintly visible and a soft bloom; two round lamps, ALLEY
  OPEN and WINNER, that look lit from behind when on. Leading zeros of the
  score are unlit.
- **Balls.** Polished hardwood, each with its own strong grain, a soft
  highlight that stays under the lamp, a contact shadow. **The grain turns as
  the ball travels**: keep a 3D orientation per ball id in the view and turn
  it about the axis across the direction of travel by `distance / r` each
  frame (in the air it keeps its last spin rate). A flat disc that slides
  fails the brief. Height: a ball at height `z` is drawn a little larger
  (suggest a factor `1 + z / (2.2 * H)`... choose what looks right) and its
  shadow separates from it, shifts away from the lamp and softens. A `DROP`
  ball sinks: it shrinks, darkens and is clipped by the hole.
- **The hand ball** at `frame.hand`, lifted slightly, with a soft shadow.

Rules:

- The static machine is baked once into an offscreen canvas and blitted each
  frame; rebuild only when `geo` or the pixel scale changes. Read the pixel
  scale from `ctx.getTransform()`. Cap the offscreen at about 6 million
  pixels. Read `public/recroom/games/shuffleboard/view.js` for the pattern
  (`ensure`, sprite baking, `dispose`).
- 60 fps on an iPad with nine balls moving: no `filter`, no `shadowBlur`, no
  large gradients in the per-frame path. A workable ball recipe: a small
  cube-map or lat-long grain texture per wood, baked once; each frame, raster
  each ball into a small `ImageData` (per pixel: sphere normal, rotate by the
  ball's orientation matrix, look up the texture; no trig per pixel), then
  composite a pre-baked shading sprite (limb darkening, highlight) over it.
  On one iPad a ball is about 20 CSS px in radius; on two iPads about 40.
- Digits and lamps are cheap sprites; redraw the glass's changing parts only.
- `dev/alley-art.html` (`noindex`): a page with no lobby that imports the
  real `view.js`, `tuning.js`, `sim.js` (package A's; guard for it being
  absent while you work by stubbing balls) and shows the machine at the
  one-iPad scale (whole lane fitted into 820 x 1180) and at the two-iPad
  scale (lane width = canvas width, scrollable or two canvases), with waiting
  balls, a hand ball, sample balls on the lane, in the air and on the board,
  a button that rolls a ball through the real sim on a loop, and controls for
  score, balls played and the two lamps.
- Since you cannot open a browser, also write a node check (it may live in
  `dev/` or be run inline) that imports `view.js` with a stub `document` and
  a stub 2D context and calls `draw` for a few frames without throwing.

## 7. `lobby.js`, `index.html`, `style.css` (package C)

- `settings.game`: `'shuffleboard'` (default) or `'alley'`, sanitised on
  load, saved with the other settings under the same key.
- **Picker.** The Alley card becomes selectable: no `disabled`, no "Coming
  soon" stamp. Its name and line of text come from `NAME` and `TAGLINE` in
  `./games/alley/name.js` (set by `lobby.js`; the HTML holds no name). Its
  `data-game` becomes `alley`. Tapping a selectable card selects it
  (`.selected`, `aria-pressed`), saves `settings.game` and updates the ways
  to play. Darts and Bowling stay "coming soon".
- **Ways to play follow the game.** Shuffleboard: exactly as today. Alley:
  one button, `#way-solo`, "One iPad" / "Nine balls. Beat your best."; the
  other three are hidden; a small note under it says two iPads comes next.
  `#way-solo` starts at once, with no setup screen:
  `onStart({ mode: 'solo', transport: null, code: null, gapMm, target, game: 'alley', bot: null })`.
- Every other `onStart` carries `game: settings.game` (which is
  `'shuffleboard'` on those paths). A guest joining a table is always
  shuffleboard for now.
- `lobby.refresh()` redraws the picker and the ways from `lobby.settings`.
- Nothing else about pairing, joining, rejoining or the setup screen changes.
  Shuffleboard's flow must be byte-for-byte the same to the player.
- Keep every existing DOM id. `main.js` is the lead's: do not edit it.

## 8. `games/alley/play.js` and `main.js` (lead)

`main.js` starts a game by `session.game`. Shuffleboard keeps its existing
path. Alley gets `createPlay({ canvas, ctx, session, ... })` from `play.js`,
which owns the sim, the rules, the flick, the view and a small DOM HUD
(message line, game-over card), and exposes `frame(now, blocked)`,
`resize(cw, ch)`, `restart()`, `setTuning(t)`, `underWay`, `dispose()`.

On one iPad the machine's world is always the reference shape: `H` is the
window's height and `W = H * 820 / 1180`, whatever the window's width. The lane
view fits and centres it, so a browser tab or a landscape window shows the same
machine, smaller. On a resize everything in play is scaled by the change in
`H` and carries on. If `createPlay` throws, `main.js` goes back to the lobby
with a message.

---

# M2: two iPads

PRD-alley-roll section 11, M2: the machine across the seam, stamped shots,
nine balls each, the table turn, winner, tie-break, the watcher's readout,
reconnect. Still no coin, lever, tickets, sound or saved best score (M3).

## 9. M2 packages and who owns which file

| Files | Owner |
|---|---|
| `games/alley/rules.js` (add `createMatch`), `games/alley/table.js` (new), `games/alley/sim.js` (only if a bug is found), `tools/recroom-alley-test.mjs` (match checks), `tools/recroom-alley-duo-test.mjs` (new) | package A |
| `games/alley/view.js`, `games/alley/theme.js`, `dev/alley-art.html`, `tools/recroom-alley-view-check.mjs` | package B |
| `lobby.js`, `index.html`, `style.css` | package C |
| `games/alley/play.js`, `main.js`, `games/alley/tuning.js`, `games/alley/name.js`, this contract | lead |

Nobody edits a file they do not own. Nobody edits shuffleboard's files
(`table.js`, `turns.js`, `hud.js`, `tuning.js`, `games/shuffleboard/*`),
`lane.js`, `flick.js`, `audio.js`, `transport.js` or anything of Air Hockey's.
The game's name is only ever read from `name.js`; the words in PRD decision
"Name" that we do not ship must not appear in any file.

## 10. `rules.js`: `createMatch` (package A)

`createGame` stays as it is (one player's run of balls). Add:

```js
export function createMatch({ players = 2, firstSeat = 0 } = {})
```

| Member | Meaning |
|---|---|
| `players` | 1 (one iPad) or 2 |
| `first` | the seat that rolls first in this match |
| `turn` | the seat rolling now |
| `stage` | `'main'` (nine balls each), `'tie'` (one ball each, repeated), `'over'` |
| `scores` | `[n, n]`, running totals, tie balls included |
| `game` | the current run: `createGame({ balls: 9 })`, or `{ balls: 1 }` in a tie-break |
| `canRoll` | `stage !== 'over' && game.canRoll` |
| `onRoll()`, `onBack()`, `onScore(v)` | forwarded to `game`; `onScore` also adds to `scores[turn]` |
| `inningDone` | `game.over`: every ball of this run has dropped |
| `endInning()` | call once when `inningDone`. Returns `{ next, over, tie }`. Other seat has not rolled in this round: `turn` becomes that seat, a fresh `game`, `{ next: seat, over: false, tie: false }`. Both have: scores differ (or `players === 1`, after its only run) → `stage = 'over'`, `winner` set, `{ next: null, over: true, tie: false }`. Scores equal → `stage = 'tie'`, `turn = first`, a one-ball `game`, `{ next: first, over: false, tie: true }`, and again after every tied pair of tie balls. |
| `winner` | seat or `null` (always 0 when `players === 1`) |
| `toBeat` | the other seat's total once that seat has finished its nine, else `null` |
| `reset({ firstSeat })` | new match |
| `getState()`, `setState(s)` | plain JSON, round trips exactly, including the inner `game` |

## 11. `games/alley/table.js`: one device's copy of the game (package A)

No DOM. Tested headless by wiring two of them together, as
`tools/recroom-table-test.mjs` does for shuffleboard. Read `public/recroom/table.js`
first: this is the same idea with a different turn flow.

```js
export const HOLD_MS = 1400;   // the score holds after a run's last ball
export const SPIN_MS = 1000;
export function createAlleyTable({ mode, cfg, tuning, view, send, rtt, peerPresent, random, now, on })
```

`mode` is `'solo' | 'host' | 'guest'`. The host is seat 0, the guest seat 1,
solo is seat 0 with `players: 1`. The host (or the only iPad) is the
authority for whose turn it is, the scores and every change of phase.
`cfg` is the world (`{W, H, G}`; a guest passes the host's). The table owns
`lane` (`createLane(cfg)`, `setView(mode, view.w, view.h)`), `sim` and `match`.

### Members

| Member | Meaning |
|---|---|
| `mode`, `sim`, `match`, `lane` | |
| `cfg`, `tuning`, `epoch` | getters. `epoch` counts matches on this table |
| `phase` | `'roll'`, `'hold'` (the beat after a run), `'spin'`, `'over'` |
| `facing` | the seat the table faces (the roller's end is on that seat's iPad) |
| `spinning`, `calibOn`, `lastTick`, `waiting` | `waiting`: this device may not roll because the host is still resolving balls |
| `localSeat()` | 0 for host and solo, 1 for guest |
| `canRoll(seat = localSeat())` | `phase === 'roll'`, it is that seat's turn, `match.canRoll`, the seam target is off, not `waiting`, and (guest) the host is present |
| `roll(shot)` | a flick from this device: `{x, y, vx, vy}`. Returns the ball, or `null` when `canRoll()` is false. **The ball is in this device's sim before `roll` returns** (T2) |
| `tick(now)` | every frame, and from a timer while the tab is hidden |
| `onMessage(msg)`, `onPeer(ev)`, `sync()`, `resync()`, `applyState(msg)`, `stateMsg()` | as in shuffleboard's table |
| `again()` | a new match. Either device may ask; the authority does it. The seat that rolled second goes first (PRD 6.1 step 2) |
| `requestCfg(cfg, tuning)` | authority: new world or tuning, applied and sent once no ball is moving and the table is not turning |
| `setView(w, h)`, `setCalib(on)` | as in shuffleboard's table. While the seam target shows nobody can roll |

### Events (`on(type, data)`)

`cfg`, `cancelInput`, `notice {text}`, `calib {on}`, `restart`,
`roll {seat, local, id}`, every sim event under its own type with `seat`
added (`score`, `back`, `launch`, `land`, `lip`, `net`, `hit`, `rail`, `gone`),
`inning {seat, score}` (a run ended), `tie`, `spin {durMs, delayMs}`,
`turn {seat}` (the table now faces `seat` and they may roll),
`over {winner, scores}`.

### Driver and follower

In each run one device is the **driver** (the roller's: `localSeat() ===
match.turn`; solo is always the driver) and the other the **follower**.

- The driver steps its sim in real time, only while a ball exists
  (`sim.tick` does not advance on an empty table). A flick enters the sim at
  once and is sent as `roll` stamped with the driver's `sim.tick` at that
  moment.
- The follower adds each ball when its own `sim.tick` equals the stamp, so
  both sims see the same balls at the same ticks and end identical.
- The follower never steps from tick `t` to `t + 1` until it knows every
  roll stamped `t` has arrived. The driver tells it: every `roll` and every
  `beat` carries a tick `k`, promising "nothing of mine enters before `k`".
  The driver sends a `beat` at least every 6 ticks while a ball is moving and
  one more at the tick its table empties. The follower steps only while
  `sim.tick < safe`, where `safe` is the largest `k` seen.
- The follower plays smoothly: when its table goes from empty to moving it
  waits for a small buffer (about 10 ticks, or 200 ms, whichever first), then
  steps at real time, a little faster while it is more than about 30 ticks
  behind, and simply waits when it has caught up with `safe`. It never runs
  up a debt of time while waiting.

### Messages

| Message | From | Meaning |
|---|---|---|
| `{t:'cfg', game:'alley', W, H, G, tuning}` | host | the world. A guest whose balls are moving keeps it until they stop |
| `{t:'state', epoch, gen, phase, facing, match, sim, spin, calib, wait}` | host | everything. `spin` is `{from, to, elapsed, dur}` or `null`. `wait: true`: the host is still resolving moving balls; show them, do not roll, another `state` follows when the table is empty |
| `{t:'sync'}` | guest | send me `cfg` and `state` |
| `{t:'roll', e, g, k, x, y, vx, vy}` | driver | a ball entering at tick `k`. `e` is the epoch, `g` the generation (below) |
| `{t:'beat', e, g, k}` | driver | see above |
| `{t:'again', e}` | guest | please start a new match |
| `{t:'calib', on}` | host | the seam target |

A message with an old `e` or `g` is ignored, except that the host answers a
stale `roll` with a `state` so the guest falls back into step.

### Phase changes (authority only; the guest takes them from `state`)

- **Start and `again()`:** the first seat is random (`random()`), the
  rematch's is the other seat. If the table does not face it, `phase = 'spin'`
  first. Solo never spins.
- **End of a run:** `phase === 'roll'`, `match.inningDone` and the
  authority's own sim is empty → `phase = 'hold'` for `HOLD_MS`, emit
  `inning`. Then `match.endInning()`: over → `phase = 'over'`, emit `over`;
  otherwise turn the table to `next` (`phase = 'spin'`, both tables start
  together using half the round trip, as shuffleboard does, capped at 150 ms)
  and then `phase = 'roll'`, emit `turn`. A `state` goes out at every change.
- The guest adopts a `state` at once, unless its own balls are still moving
  and the state's table is empty: then it waits for them to stop, at most
  600 ms, so nothing visibly snaps.

### When the link breaks (T5)

- **Generation.** `gen` starts at 0 for each match and goes up each time the
  host takes over a run.
- **Host following a guest that goes quiet:** if balls are moving on the
  host and it has had to wait at `safe` for 1000 ms, or the guest has left,
  the host takes over: `gen += 1`, it free-runs its own sim until the table is
  empty, and sends `state` (`wait: true` while balls move, then `wait: false`).
  Rolls stamped with the old `gen` are refused and answered with `state`.
  From the `wait: false` state the guest rolls on as the driver.
- **Guest following a host that goes quiet:** waited at `safe` 1500 ms with
  balls moving → send `sync`. The host's `state` carries the moving sim and
  its tick; the guest sets `safe` to that tick and follows on.
- **Rejoin or reload:** the guest sends `sync` and gets `cfg` and `state`.
  Scores, balls played and whose run it is are in `match`. Balls the guest
  rolled that never reached the host are not played.
- A guest cannot roll while the host is absent (`notice`: "Not connected to
  the other iPad yet.").
- A hidden tab: `tick` is still called about four times a second and makes up
  to 3 s of sim time in one call.

## 12. `tools/recroom-alley-duo-test.mjs` (package A)

Plain node, exit 1 on a failure, prints `N of N checks passed` last. Two
tables joined by a fake link with a per-message delay (in order, as the real
link is), driven by a fake clock in uneven frames.

- **T1:** 100 complete two-player games with random rapid-fire timing and a
  random delay of 20 to 250 ms. In every game both devices report the same
  hole for every ball id, the same totals after each run and the same
  winner. Print the seeds so a failure can be replayed.
- The driver's ball is in its sim when `roll` returns; the follower never
  steps past `safe`; the follower's lag stays bounded.
- One table turn per run, both tables turning together; the rematch's first
  roller is the other seat; a tie goes to one ball each until the scores differ.
- Guest drops while its balls are moving → the host resolves them, the guest
  comes back, gets `state`, and the game finishes with both in agreement.
  Same for a host-rolling run with the guest dropping and returning, and for a
  guest that "reloads" (a brand new table object built from `cfg` + `state`).
- A stale `roll` (old `g` or `e`) is refused and answered with `state`.
- Solo mode: nine balls, `over`, `again()` works, no message is ever sent.
- `rules.createMatch` checks go in `recroom-alley-test.mjs`.

## 13. `view.js` in M2 (package B)

Justin's notes on M1 (2026-12-07), which this package applies:

1. **Rings and holes need depth.** "Right now, they're too straight down.
   They need to be angled a little bit so they look like they cup and catch
   [the balls] ... because it's up, you'd kind of see the angles a little bit:
   the sides of some of those cups and the rings." The board rises away from
   the roller, so the roller sees it at a slant: the **inner face of each
   ring's far wall**, the **outer face of its near wall**, and the **far inner
   wall of each hole** going down into the dark. Draw the rings and cups as
   raised walls with visible height and the holes as deep cups, not flat
   outlines. Keep every collider where it is: a ring's base circle and a
   hole's rim stay exactly on `geo.rings[i]` (R, cx, cy, hole), because the
   balls are placed by the sim. Height shows as an offset of the wall's top
   edge up the board and of a hole's floor down the board, by a small fixed
   slant (about 0.35 of the height), consistent across every ring.
2. **The sides either side of the alley need work.** He likes the balls and
   the weathering of the lane; the yellow side rails are plain by comparison.
   Give them form and the same care: a raised rail with a lit top edge and a
   shadowed inner face down to the cork, worn enamel with wood showing at the
   edges and chips, the riveted aluminium strip, the instruction plate set
   into the surface, grime in the corners. Photos 2, 6 and 7 in PRD section 8.

New for two iPads:

- `frame.toBeat`: a number shows a small "TO BEAT" window with that score in
  dimmer digits on the score glass (PRD 6.1 step 6); `null` or `undefined`
  shows nothing and leaves no empty box.
- `view.drawSeamTarget(ctx, cfg)`: the seam target, drawn in room
  coordinates (the caller has applied `lane.applyRoomTransform`). Same
  signature and geometry as shuffleboard's (read
  `games/shuffleboard/view.js`): a ring and a cross centred on the seam.
- The machine is drawn through `lane.applyLaneTransform`, which on two iPads
  is 1 lane px = 1 CSS px, flipped 180 degrees on the guest, and **rotated
  through every angle while the table turns**. Nothing may assume the
  transform is upright or axis-aligned.
- No canvas may be larger than 4096 px on a side or 16 million px in area
  (iPad Safari). At 1640 px wide the whole machine is about 4800 px long, so
  bake it as two canvases (board half, lane half) or more, with no visible
  join.
- Still 60 frames a second with nine balls moving at two-iPad size.

## 14. `lobby.js` in M2 (package C)

- With the alley card chosen the ways are **Two iPads** and **One iPad**
  (`#way-solo`, as now). Pass and play and Play the computer stay hidden for
  this game. The "Two iPads comes next" note goes.
- Two iPads for the alley goes through the same host / join screens as
  shuffleboard, but its setup screen has no "First to" choice and no level
  (T6). The host's session is `{ mode: 'host', transport, code, gapMm, target,
  game: 'alley', bot: null }`.
- A guest's session still says `game: 'shuffleboard'`: a guest learns the
  game from the host's `cfg` message (`game: 'alley'`, absent for
  shuffleboard), and `main.js` handles that.
- Shuffleboard's flow does not change.

## 15. `play.js` and `main.js` in M2 (lead)

`createPlay` runs every mode on `createAlleyTable`. `main.js` passes the
session, `send`, `rtt` and `peerPresent`, routes `onMessage` and `onPeer` to
`play`, builds a guest's runner when the host's `cfg` says `game: 'alley'`,
and gives the host the seam target and the tuning panel. A small readout on
each iPad, the right way up for its own player, shows both scores and the
ball number (T3).

## 16. Changes after the M2 review

These replace what sections 11, 13 and 15 say where they differ.

- **`cfg` carries the tick it was made at** (`k`, the host's `sim.tick`; its
  table was empty then). A guest keeps `cfg` messages in order and applies
  each one only when its own table is empty and no queued roll is stamped
  before that `k`. So a guest that lags never plays a ball on the wrong lane.
- **A change of lane or tuning during the guest's innings starts a new
  generation.** One of the guest's rolls may be in the link, made on the old
  lane; the host cannot know. It bumps `gen`, sends `cfg` and then `state`,
  and refuses the old roll as it refuses any roll of an old generation. The
  guest gets that ball back.
- **A guest does not ask for a `sync` in the middle of its own live run**
  when its tab comes back to the front: the host is following that run, and
  asking would make it take the run over. It still asks after a reconnect.
- **A long gap between two ticks (over 400 ms) is a pause, not silence.**
  The quiet timers start again after one, so a suspended host tab does not
  take over a run whose news is waiting to be read.
- **`main.js` passes `'left'` on to the alley's table**, so the host finishes
  a run the guest left in the air without waiting out the quiet timer.
- **The walls stand taller on screen** (`LEAN` 0.8) with darker faces, and a
  ball on the board is drawn behind any wall that stands between it and the
  roller: the near half of a ring it is inside, the far half of a ring it is
  beyond. That is done by painting the baked machine again inside the wall's
  outline (`wallPath`); there are no rim sprites.
- **The watcher's readout** is one row in the dark band of the ball return
  along the seam edge. The roller's stays on the left rail.
- A guest that presses Play again with the link down is told
  "Waiting for the other iPad…".

## 17. M3 packages and who owns which file

M3 is the arcade touches and the sound: coin, lever, lamps, bell, ticket
strip, every sound, and the saved high score (PRD 7.4 and R6). Three packages
on disjoint files; the lead wires them together.

| Package | Files | Sections |
|---|---|---|
| A. Logic | `games/alley/rules.js`, `games/alley/table.js`, new `games/alley/arcade.js`, `tools/recroom-alley-test.mjs`, `tools/recroom-alley-duo-test.mjs` (`sim.js` only for a bug, and say so) | 18, 19, 20 |
| B. Art | `games/alley/view.js`, `games/alley/theme.js`, `dev/alley-art.html`, `tools/recroom-alley-view-check.mjs` | 21 |
| C. Sound and tickets | new `games/alley/sounds.js`, new `games/alley/tickets.js`, new `dev/alley-sound.html`, new `tools/recroom-alley-sound-check.mjs` | 22, 23 |
| Lead | `games/alley/tuning.js`, `audio.js`, `games/alley/play.js`, `main.js`, `index.html`, `games/alley/name.js`, this file | 24 |

Already in place (lead): `alleyGeometry` returns `slot`, `coin` and `lever`
(below), `TUNING.ticketPoints` (30), and the shell's audio object has
`audio.output`.

```
slot  { x, y, w, h }      the slit in the coin plate (centre, size), on the left rail
coin  { x, y, r }         where the dime rests, just nearer the roller than the slot
lever { x, y0, y1, r }    the knob's centre travels from y0 (at rest) to y1 (pulled, nearer the roller)
```

All three are centred across the left rail (`x = x0 / 2`). At the reference
size (820 x 1180, gap 94): slot y 2017, coin y 2100 r 23.6, lever y 2183 to
2366 r 28.3; the lane's near end `y1` is 2419. On one iPad everything is half
that size, so hit areas must be generous (section 20).

Rules for every package: touch only your files; no commits; the trademarked
name of the real game, and sound-alikes of it, appear in no file; nothing here
may change how a ball moves or where it lands (the sim is not touched).

## 18. `rules.js`: the coin and the lever (package A)

The match knows how far the roller has got with the coin and the lever, so a
reload or a rejoin keeps it and both iPads agree on it.

- `match.prep` is `{ coin: boolean, racked: number }` for the current innings.
  `racked` is how many of this innings' balls the lever has let into the
  chute, 0 to `match.game.balls`.
- A new innings in the `'main'` stage (the start of a match, `reset`, the turn
  passing to the other seat) starts at `{ coin: false, racked: 0 }`.
- A tie-break innings needs no coin and no lever: it starts complete,
  `{ coin: true, racked: 1 }`.
- `match.ready`: `coin && racked >= game.balls`.
- `match.canRoll` is also false until `match.ready`.
- `match.dropCoin()`: sets `coin`; true if that changed something. Nothing
  once the match is over.
- `match.rack(n)`: needs the coin; `racked = max(racked, min(n, game.balls))`;
  true if it changed.
- `match.mergePrep({ coin, racked })`: the same two rules together, never
  backwards; true if anything changed. (The same merge on both devices in any
  order ends in the same place.)
- `match.inning`: innings started in this match, from 0; plus one each time
  the turn passes or a tie-break round starts; 0 again on `reset`.
- `getState()` carries `prep` and `inning`; `setState()` takes them (a state
  without `prep` counts as complete).
- `ticketsFor(score, tuning)` (exported): `floor(max(0, score) /
  tuning.ticketPoints)`.

`createGame` and the M1 exports stay as they are.

## 19. `table.js`: the coin and the lever across the link (package A)

- `table.canPrep(seat = localSeat())`: phase `'roll'`, the seat is this
  device's and is the roller, the match is not over and not yet `ready`, the
  seam target is off, not `waiting`, no state pending, and a guest has its
  host.
- `table.coin()`: when `canPrep()` and `match.dropCoin()`: emits `coin`
  `{ seat, local: true }`, sends `prep`, returns true.
- `table.rack(n)`: when `canPrep()` and `match.rack(n)`: emits `rack`
  `{ seat, n: match.prep.racked, local: true }`, sends `prep`, and when the
  innings is now ready emits `ready` `{ seat }`. Returns true.
- Message `prep { t, e, i, c, n }`: epoch, `match.inning`, coin 0/1, racked.
  It is **not** tied to a generation: generations are about balls in the sim,
  and the coin and lever have none.
- Receiving `prep` (either device): ignored unless `e` and `i` are current
  and the sender is the roller of this innings. Then `mergePrep`, and `coin`,
  `rack`, `ready` are emitted for what changed, with `local: false`.
- A guest adopting a `state`: the roller's own device knows best how far its
  roller has got. If the adopted state is the same epoch and innings and this
  device is its roller, merge the prep it had before into the new state; if
  that moved anything, send `prep` again. No `coin` / `rack` events for a
  state that was adopted.
- `again`, New game and a new innings reset the prep through the match.
- One iPad: the same calls, no messages.

`canRoll()` needs nothing new: it follows `match.canRoll`.

Tests (`recroom-alley-test.mjs`): the prep rules above, `ticketsFor`. Tests
(`recroom-alley-duo-test.mjs`): the existing scenarios do the coin and the
lever before they roll (the autoplay does them with random timing); a roll
before `ready` is refused; the watcher's device learns of the coin and each
ball; a guest reload in the middle of the lever keeps the count; a host
`state` that crosses a guest's `prep` (a lane change during the lever) ends
with both devices on the higher count; a tie-break innings needs neither; a
rematch needs both again. The hundred-game run still ends in agreement.

## 20. `games/alley/arcade.js`: the coin and the lever under a finger (package A)

Pure logic, no DOM, no clock of its own, runs under node. The lead feeds it
pointer positions already in lane coordinates.

```js
const arcade = createArcade({ geo, on });   // on(type, data)
arcade.setGeo(geo);
arcade.sync({ active, coin, racked, balls }); // every frame, before tick: what the match says
arcade.down(x, y, tMs) -> boolean             // true when a control took the finger
arcade.move(x, y, tMs);
arcade.up(tMs);
arcade.cancel();
arcade.tick(nowMs);
arcade.held    // a finger is on a control
arcade.coin    // null, or { x, y, drop } for the view: the dime's centre and how far into the slot (0 to 1)
arcade.lever   // 0 (at rest) to 1 (pulled all the way)
```

`active` is `table.canPrep()`. What `arcade` reports through `on`:

| type | when | the lead then |
|---|---|---|
| `coin` | the dime has gone all the way into the slot | calls `table.coin()` |
| `rack` `{ n }` | the held lever lets ball `n` go | calls `table.rack(n)` |
| `coinPick` | a finger took the dime | sound |
| `ratchet` `{ step }` | the lever passed another notch on the way down (six over the travel) | sound |
| `leverBack` | the lever sprang back | sound |

**The dime.** It shows (`arcade.coin` is not null) while the match says the
coin is not in, whether or not this device may touch it. A finger takes it
anywhere within `max(2.2 * coin.r, 0.45 * geo.x0)` of its centre, or anywhere
on the slot (a box `3 r` wide and `slot.h + 2 r` tall round the slit, `r` the
ball radius). Then it follows the finger. On release it goes in if the finger
hardly moved (a tap: less than `coin.r`) or the dime's centre is within
`1.8 * coin.r` of the slot; otherwise it slides back to rest (180 ms). Going
in: a glide to the slot (220 ms), then the drop (180 ms, `drop` 0 to 1), then
`coin` is reported once. If the match still says no coin half a second later
(the table refused), the dime is back at rest.

**The lever.** It works when `active`, the coin is in and `racked < balls`. A
finger takes it anywhere across the left rail (`0 <= x <= geo.x0`) between
`lever.y0 - 1.5 * lever.r` and `lever.y1 + 1.5 * lever.r`. The knob keeps its
offset from the finger and stays between `y0` and `y1`; `arcade.lever` is how
far along. While it is at 0.9 or more, balls go: the first after 120 ms, then
one every 230 ms, each reported as `rack { n }` with `n` one more than the
higher of what `sync` last said and what this lever has already reported.
When `n` reaches `balls` the lever lets go by itself and ignores that finger
until it lifts. Let go early and the balls stop where they are; the lever can
be pulled again. Released, let go, cancelled or no longer `active`, the knob
runs back to 0 in 160 ms and `leverBack` is reported once.

Nothing here reads the time except through `tMs` / `nowMs`, and nothing is
random, so the tests in `recroom-alley-test.mjs` can drive it: a tap, a drag
into the slot, a drag let go elsewhere, the lever held for nine, the lever
let go at four and pulled again, `sync` taking the coin away, `active` going
false in the middle of each.

## 21. `view.js` in M3 (package B)

New things on the roller's left rail, drawn to the standard of the rest of
the machine (enamel, steel, wear, one warm lamp up and to the left):

- **The coin plate**: a plate round `geo.slot` with a slit a dime could go
  through edge-on, and our own lettering (for example `10¢` and `COIN`). Below
  it a shallow dish or ledge at `geo.coin` where the dime waits.
- **The dime**: `frame.coin` is null (no dime) or `{ x, y, drop }`. A milled
  silver coin of our own design (no real coin's portrait or wording), with a
  shadow that grows a little when it is off its rest (under a finger). `drop`
  0 to 1 is it going into the slit: by 1 nothing of it shows.
- **The lever**: a slotted track from `geo.lever.y0` to `geo.lever.y1`, a
  steel arm and a round knob of radius `geo.lever.r` at
  `y0 + frame.lever * (y1 - y0)`, with its shadow. A small plate beside or
  above it in our own words (for example "Pull lever. Hold until nine balls
  show.").
- The plates and the track are baked into the machine; the dime and the knob
  are sprites drawn each frame.
- **Balls coming down the chute**: `frame.waiting` is how many balls are in
  the chute, as now. When it is one more than in the frame before (and that
  frame was under half a second ago), the new ball, the one farthest from the
  roller, rolls down from the chute's far end to its place in about 260 ms and
  settles with a small knock; its grain turns as it comes. Any other change
  is drawn at once, as now.
- **Lamps**: `frame.lamps` is `{ open, ready, winner }`. `open` lights ALLEY
  OPEN only, `ready` lights ROLL NOW only (today `open` lights both).
- **High score window**: `frame.best` is a number or null. When it is a
  number the small window that shows TO BEAT shows it instead, lettered HIGH
  SCORE. (`frame.toBeat` is null on one iPad, `frame.best` is null on two.)
- Nothing new may be drawn where a ball can be on the lane, and the left
  rail's "Nine Balls" plate stays. On two iPads a small readout sits on the
  left rail around 42% down the roller's screen; keep the new parts clear of
  it (they are well below).

`dev/alley-art.html` gets controls for all of it (dime: none / rest / a drag
position / the drop; lever 0 to 1; waiting count with a "one more" button to
see the arrival; lamps; high score). `recroom-alley-view-check.mjs` checks
that a frame with every new field draws without throwing, that `frame.coin =
null` and `frame.lever = 0` leave the lane pixels alone, and still checks for
the banned words.

## 22. `games/alley/sounds.js` (package C)

Every sound of this game, synthesised with Web Audio, no files, none of
shuffleboard's. `createAlleySounds(audio)` takes the shell's audio object and
plays into `audio.output` (`{ ctx, out }`, or null until the shell has
unlocked sound; the Sound toggle is applied after `out`, so this module never
checks it). Every function is a silent no-op while `audio.output` is null,
and nothing here ever throws. `level` is 0 to 1.

| call | what it is |
|---|---|
| `rumble(id, level)` | a ball rolling on cork: one voice per `id`, called every frame with the ball's speed as a level; a voice not called for 120 ms fades out. At most six voices; the quietest gives way. |
| `quiet()` | every rumble voice fades out now |
| `thump(level)` | a ball hitting the ramp and leaving the lip |
| `land(level)` | a ball landing on the board |
| `clack(level)` | a ball against a ring lip or wall (hard, woody, short) |
| `knock(level)` | ball against ball |
| `rail(level)` | ball against a side rail |
| `net(level)` | ball into the netting (soft, ropey) |
| `drop(value)` | a ball going down a hole and rolling away underneath (a hollow drop, then a second or so of muffled rolling); a little brighter for higher values |
| `gutter()` | a ball into the trough at the bottom of the board, scoring nothing |
| `back()` | a ball that came back down the lane to the rack |
| `tick()` | the score counter moving ten (a relay click) |
| `bell(kind)` | a real struck bell: `'hundred'` one ring, `'winner'` a run of rings, `'best'` a longer run |
| `coin()` | the dime falling in: metal on metal, then a clink below |
| `coinPick()` | a finger lifting the dime (tiny) |
| `ratchet()` | one notch of the lever |
| `leverBack()` | the lever springing back to its stop |
| `ballDown()` | one wooden ball clattering into the chute and knocking the one before it |
| `ticket()` | one ticket's worth of printer chatter |
| `lose()` | the result for the player who did not win: short and plain |

Short sounds are rate-limited so nine balls at once cannot stack into noise
(no more than about a dozen voices alive, and the same sound not twice within
25 ms). `dev/alley-sound.html` is a plain page with a button for each call
(and a held slider for `rumble`) so they can be auditioned and tuned; it
makes its own audio object from `../audio.js` and unlocks on the first press.
`tools/recroom-alley-sound-check.mjs` runs under node: the module imports,
every call is a no-op without audio, every call works against a small fake
`AudioContext` without throwing, the voice cap holds, and the banned words
are absent.

## 23. `games/alley/tickets.js` (package C)

The ticket strip on the result card. DOM and CSS only (its styles live in
the module and are added to the page once); Walnut Bar colours for the frame
(`var(--slate)`, `var(--brass-dark)`, `var(--chalk)`), paper tickets in an
old arcade style of our own design.

```js
const strip = createTicketStrip();
card.append(strip.el);
strip.print(count, { onTicket });   // feeds `count` tickets out, calling onTicket() for each
strip.clear();                      // empty and still (a new game)
strip.dispose();
```

A slot with the strip feeding out of it sideways, perforated between
tickets, each ticket lettered in our own words with a running number. At
most about six tickets are in view; older ones run off the end. Beside it the
count climbs ("7 tickets", "1 ticket", "No tickets this time"). All `count`
tickets are out within about 2.5 s however many there are. `print` while
printing starts again. Nothing is stored. `prefers-reduced-motion`: the count
is shown at once with a still strip. The sound check tool also covers this
module's pure parts (the timing plan for a count, the wording).

## 24. `play.js`, `main.js` and `index.html` in M3 (lead)

- Pointer events on the rail go to `arcade`, on the lane to the flick; the
  two areas do not overlap.
- `frame.waiting` is `match.prep.racked - played` (less one for a ball in the
  hand).
- **Which iPad makes which sound.** On two iPads each device plays what
  happens on its own screen, so nothing is heard twice a moment apart: a
  sound that belongs to a place on the lane plays where that place is drawn;
  the coin, lever and chute play on the roller's device; the score tick and
  the bell for a 100 play on the device showing the glass; at the end the
  winner's iPad rings the bell, the other plays the plain losing notes, and
  each prints its own tickets. One iPad plays everything.
- **High score** (one iPad): saved under `recRoom.alley.best.v1`, shown in
  the glass's small window, lit and rung when beaten, cleared from the menu
  after a confirm.
- A line of help walks a first-time roller through coin, lever, roll.

## 25. M3 after review

Settled in the lead's review and the QA pass:

- A `cancelInput` from the table drops a held ball but leaves the coin and
  the lever alone. A state that arrives while the lever is held keeps the
  roller's prep (section 19), and `arcade.sync` lets go by itself when the
  control no longer applies.
- A touch on the coin and lever plates never picks up a ball, so a hand that
  goes back to the lever after the ninth ball is not a roll. `flick.js` is
  shared, so `play.js` filters the touch before it reaches the flick.
- A rumble voice starts only above level 0.05 and stops below 0.02, so a ball
  at the edge of silence does not start and stop a voice every frame.
- `startAlley` in `main.js` disposes a runner that is already there before it
  makes a new one.
- The ticket strip takes the game's name from `name.js`; the count sits under
  the strip so both fit the result card.
- One iPad shows HIGH SCORE 0 until a score is saved.
- Left as is: a `prep` message that arrives before the state that starts its
  innings is dropped, and the next `prep` or `state` puts the watcher right;
  after a long pause with the lever held the remaining balls arrive at once.

## 26. After the first iPad try: a steeper board, and ring hits with some drama

Justin's notes with a photo of an old machine: the target board should look
more tilted, and a ball hitting a ring should sometimes be a bigger moment.

**The board (lead, `view.js`, done).** Ring and cup walls are drawn
`WALL_LOOK` (2.4) lip heights tall through `wallRise(g)`, so cups read as
standing cylinders and rings as tall bands. Walls are painted far to near in
halves. The board's light falls off more toward the near end. Physics is
untouched: `geo.lipH` is still the real lip.

**Ring hits.** The sim is not changed (a sweep of 729 rolls showed the bounce
values barely change how lively a ball is, and they move the scores). The
drama is in what is seen and heard.

- `play.js` (lead) turns each `lip` event into a hit and passes the live ones
  in the frame: `frame.hits = [{ ring, x, y, power, t0 }]`. `ring` is the ring
  id, `(x, y)` the ball's centre at the hit in lane px, `power` 0 to 1 from
  the hit speed (`speed / (1200 * geo.s)`, clamped), `t0` the `nowMs` it
  happened. Hits under power 0.12 are not passed. At most 8, each for 700 ms.
- `view.js` (worker V) draws them over the balls, on the board only, with age
  `nowMs - t0`. Nothing is baked or cached per hit; a frame with no `hits` is
  drawn exactly as before. Scaled by `power`:
  - a bright flash along the ring's top rim around the contact angle, fading
    over about 260 ms;
  - for power over 0.35, the rim shivers: two thin ghost outlines of the rim
    either side of it, swinging and dying over about 300 ms;
  - chips of paint and dust thrown from the contact point (4 to 12), falling
    down the screen and fading over 350 to 500 ms, their paths fixed by the
    hit's own numbers so both iPads would draw the same;
  - for power over 0.6, a soft shock circle opening at the contact point.
  The contact point is on the ring at the angle from the ring's centre to
  `(x, y)`, at rim height (`wallRise(g)` up the screen).
- `sounds.js` (worker S): `clack(level, size)`. `size` 0 (a cup) to 1 (the
  big ring) sets the pitch of a hollow band tone that grows with `level`; over
  level 0.6 a short rattle follows. A call without `size` sounds as it did.
- `play.js` passes `size` from the ring's radius: `(R - cupR) / (bigR - cupR)`.

**As built, after the lead's review.** The flash is a gold arc with a white
core, plus a short glow round the whole rim over power 0.5. Chips are 5 to 14
squares of 3 to 6 px at the reference size, living 400 to 600 ms (the smaller
ones first tried could not be seen at the one-iPad half size). A ball going
down a hole is darkened later, because the taller near wall already hides its
foot. The band tone runs from 1000 Hz (a cup) to 420 Hz (the big ring) with
two inharmonic partials; the lead raised its level and length after measuring
it under the click. The view check allows 700 calls for 8 hard hits. Bounce
values were left alone; `Lip bounce` and `Ring wall bounce` in the Tuning
panel are there to try on an iPad.

## 27. The board at the photo's angle

Justin, after trying section 26 on the iPads: the pictured machine's angle
looks better than ours; the point labels belong on the rings as pictured;
no sparks on a ring hit; and a ball behind a ring must not show through it.

All of it is drawing (`view.js`, worker V2). The sim, the geometry, the
table, touch input and `play.js` do not change, and nothing off the board
moves.

**Projection.** The board is seen from lower down, so it is foreshortened
up the screen. `TILT = 0.62`. For lane `y` above the trough,
`boardScreenY(g, y) = g.troughY - TILT * (g.troughY - y)`; for
`y >= g.troughY` it is `y`. Everything on the board plane is drawn through
it: the board's surface and texture, hole rims, wall feet, shadows, the
side nets. A circle of radius `R` on the board is an ellipse `R` wide and
`TILT * R` high. Balls stay round and the same size, drawn at
`(x, boardScreenY(y))`.

**Walls.** `WALL_LOOK = 3.9`, so `wallRise(g)` is about 1.38 ball radii: a
wall's rim is its foot ellipse moved `wallRise(g)` up the screen. The
flat top of a rim is foreshortened too.

**Labels**, as on the pictured machine, lettered on the walls (not
foreshortened, they stand up): 100, 50, 40 and 30 on the inside of each
cup's far wall; 20 on the outside of the 30 cup's near wall; 10 on the
outside of the 20 ring's near wall, bottom centre. Black on the cream,
about half the wall's rise tall, in our own lettering. No labels on the board's surface.

**The back.** Foreshortening frees about 340 px (reference size) between
the glass and the board's far edge. As on the pictured machine, the back
is a standing back panel in the board's own cloth, a shade darker, with a
soft crease where the board meets it and a rail along its top under the
glass. The back net hangs in front of it (the sim still catches long balls
in a net) and the side nets run up to the rail. The glass keeps its size
and place.

**Balls in the air.** A ball's height above the ground lifts it up the
screen by `AIR_LIFT = 0.6` px per px (its shadow stays on the ground), so a
flight reads as an arc. Every ball over the board, rolling or flying, is
drawn in one far-to-near pass ordered by its ground position, and each is
covered by the walls that stand in front of its ground position. A ball
high in the air shows above a wall's rim only because it is drawn higher
up the screen, never because it is drawn over the wall. This is the fix
for the ball seen through a ring.

**Ring hits.** No chips. The rim flash, glow, shiver and shock circle stay,
on the foreshortened rim.

**As built.** A ball inside a ring is covered by that ring's near half; a
ball beyond a ring is covered by both its halves. `AIR_LIFT` also applies
to a ball flying over the lane, so it does not jump as it crosses onto the
board. The back net is its old strip under the rail, in front of the
panel. A ball's shadow is still drawn round. The holes are mostly hidden
behind the near walls, as on the pictured machine: a ball that drops goes
out of sight behind the wall. The view check allows 520 draw calls for 8
hard hits (471 used).

## 28. The board laid out as on the pictured machine: a horseshoe

Justin, on the section 27 board: "the cups are wrong". The 40 belongs
inside a ring as the 30 does, and the first ring must run to the left and
right edges, so a ball that misses the 50 still scores 10. Only a ball that
does not get past the first ring scores 0. The two 100 cups stay.

This replaces the ring layout of section 2 and changes the sim (lead:
`tuning.js`, `sim.js`), the drawing (worker V3: `view.js`) and the tests
(worker T: `tools/recroom-alley-test.mjs`).

**Geometry.** `rings` keeps its seven entries, ids, values and order. What
changes:

- `r10` is the **horseshoe**: `{ id: 'r10', value: 10, shoe: true, cx, cy,
  R, hole }`. Its wall is the lower half (`y >= cy`) of the circle of
  radius `R = (bx1 - bx0) / 2` about `(cx, cy)`, so its two ends meet the
  board's sides, and above `cy` the board's own sides are its arms. Its
  lowest point is `0.5 r` above the trough, with the 10 hole just inside it.
  A point on the board is inside the horseshoe when `y < cy` or it is
  inside that circle. Everything on the board is inside it except the two
  lower corners between the arc and the trough.
- `r20` is a closed ring inside the horseshoe, its lowest point just above
  the 10 hole. In a column up its middle it holds the 20 hole, the 30 cup
  and the 40 cup, each `0.15 r` from the next, and the 40 cup `0.15 r` from
  the ring's far wall: `R20 = (gapHole + 2 hole20R + 3 * 0.15 r + 4 cupR) / 2`.
  No ball passes between the two cups or behind the 40.
- `c50` stands `0.15 r` above `r20`, inside the horseshoe.
- `c100l`, `c100r` as before, in the top corners, now inside the horseshoe.

**Scores.** Into a cup: its value. Inside `r20` and not in a cup: the 20
hole. Anywhere else inside the horseshoe: the 10 hole. The trough, and the
floorless gap before the board, now score **0** (they scored 10): the
`score` event still fires, with `hole: 'trough', value: 0`. The safety net
awards the innermost ring holding the ball's centre, the horseshoe
included, and 0 for a ball outside the horseshoe.

**Sim.** Every test that asked "inside ring g" asks `insideRing(g, x, y)`,
which knows the horseshoe. The horseshoe's wall and lip act only where the
nearest point of its circle is on the arc (`y >= cy`); above that the board
sides and nets already hold the ball. Nothing else in the sim changes, and
no tuning value changes.

**Drawing.** The horseshoe is drawn as one band: the arc, and two arms up
the board's sides to the back panel, standing in front of the side nets. It
carries no label. A ball inside the horseshoe is covered by the arc's near
wall as with any ring; the arms cover nothing (no ball can be behind them).
Labels as in section 27: 10 on the front of `r20`, 20 on the front of the
30 cup, 30, 40, 50 and 100 inside their cups.

**As built.** Each arm is drawn as a narrow strip of its inner face leaning
out over the side net (0.45 r wide, growing from nothing at the arc's end
over 4 r), and ends a wall's height above the board's far edge, not at the
back rail. The arc is painted after the nets. Straight centre shots on the
two-iPad lane: back below about 1040 px/s, 0 to 1310, 10 to 1550, 20 to
1740, 30 to 1940, 40 to 2150, 50 to 2330, then 10; a very hard shot (about
3200) can come off the back into the 50. `tools/recroom-alley-test.mjs`
checks the layout rules on every screen shape, the ladder's order, the
zero for the trough and the lower corners, and a sweep in which no ball
needs the safety net.

## 29. The rings at the pictured machine's size

Justin: the layout is right, the scale of the rings and cups to the play
area is not; compare a cup to the overall width in the photo. Measured
there, a cup is about a quarter of the horseshoe's width and the second
ring about 0.7 of it; ours were 0.16 and 0.48.

- The tuning key `cupK` (1.47) is replaced by `cupRatio`, default 2.3,
  range 1.3 to 2.6: the 30, 40 and 50 cups' ring radius over the ball
  radius. A new key, so an old saved cup size on an iPad is not kept; every
  other saved tuning value is. At the reference size a cup is 181 px wide
  (0.25 of the board) and `r20`, which follows from the cups by the section
  28 formula, 476 px (0.66).
- The two 100 cups do not grow: `CUP100_K = 1.47` in `tuning.js`, not
  tunable. At the new cup size they would not fit beside the 50.
- `WALL_LOOK` goes from 3.9 to 4.7 (a wall's rise is about 1.65 ball
  radii, a third of a cup's width), so the wider cups still read as tubes.
- The ball, the holes for 10 and 20, and every other tuning value are
  unchanged.

Straight centre shots, two-iPad lane: 20 from 1560, 30 from 1750, 40 from
2070, 50 from 2350 to 2600, then 10. From about 2870 px/s to the 3200 cap a
ball comes off the back net and drops into the 50, which now stands close
under it (on one iPad from about 2770, and at the cap into the 40). The
hardest shots did this before the horseshoe too (2900 and up). Left as it
is in this round; a softer back net would stop it but drops hard corner
shots into the 100 cups unless those move down from the back.

## 30. Solid walls, real falls, pink tickets

Justin, after playing section 29: the balls look solid but the cups do
not; a ball seems to go through them a little, or shows through them, and
does not seem to go into the holes. And the tickets should be pink (a
faded red) and come out vertically.

**The cause.** The sim's ring wall was a lip 0.44 r tall that the drawing
showed 4.7 times taller, so a ball that cleared the lip was drawn passing
through the wall; a ball in the air rose up the screen by 0.6 of its
height where a wall rose by 0.8; a ball on the board was drawn centred on
its contact point, half sunk into the surface; and a dropping ball shrank
and faded in place.

**One height for sim and drawing.** The tuning key `lipHK` is replaced by
`wallK`, default 1.7, range 0.3 to 2.2: a ring wall's height over the ball
radius (`geo.lipH`, 67 px at the reference size). A new key, so an old
saved value is not kept. `WALL_LOOK` is gone: `wallRise(g) = LEAN *
g.lipH`.

**Sim.** In the air a ball meets the nearest point of the whole wall,
from the board up to its top edge, not only the top edge: lower than the
top it bounces off the face (with `wallRest`); on the top edge as before
(`lipRest`). Scores barely move (the flight comes down steeply): the
ladder is the same within about 40 px/s.

**Drawing.** `ballLift(y, h) = LEAN * (r * overBoard(y) + h)`: over the
board a ball is a sphere standing on the slant, its centre one radius
above the surface, and it rises with height exactly as a wall's top does
(`AIR_LIFT = LEAN`). `overBoard` is 1 over the board, 0 on the lane and
ramp, and blends across the gap, so nothing jumps and the hand ball is
untouched. The shadow lies flat on the board (squashed by `TILT`). A ball
in the air grows only a little (at most a quarter). A dropping ball
falls: `4 r u^2` deep, drawn `LEAN` px down the screen per px, cut off by
the hole's near edge and the wall in front, darkening, not shrinking
away. Into the trough or the gap it goes down behind the near edge.
`HOLE_DEPTH` is 1.5 ball radii.

**Tickets** (`tickets.js`, worker K): dusty rose paper `#e0a09a`, maroon
lettering `#6e1f22`; a slit across the top and landscape tickets 150 by 42
px feeding down out of it, three in view, perforations with notches
between them, the count under the strip. The timing plan and the exports
are unchanged.

## 31. Plastic rings, paper prize tickets, one pull of the lever

Justin, 2026-12-07: the ball on a cup "sounds like glass - it should be
plastic"; the tickets redone after an old paper ticket he attached;
tickets "print below the Play again button" and dangle outside the card;
"just pulling should bring all the balls down", with the nostalgic sound
of them rolling down and slamming into each other (he chose synthesis,
no audio files); defaults ball size 0.05 and cup size 2.0.

### 31.1 Defaults (lead)

`ballRFrac` 0.05 and `cupRatio` 2.0. The keys are not renamed: a value
saved on an iPad is kept (they are his own picks from the panel).

### 31.2 `load.js` (lead): the balls coming down, one timing plan

`loadPlan(n)` gives `{ roll, arrive[], total }` in ms from the pull:
ball k (0 is the first, at the stop) knocks home at `arrive[k]`; for
nine: 700, 835, 962, 1081, 1193, 1296, 1392, 1480, 1560, still at 1740.
`roll` (450) is how long a ball is in sight coming down the chute before
its knock. The sound and the picture both read this plan.

### 31.3 `arcade.js` (worker L): one pull

No holding. The finger takes the knob as before and the ratchet clicks
as it passes each notch. The pull is made, once, when either
- the knob is dragged to `PULL_AT` (0.6 of its travel) or beyond, or
- the finger lifts with the knob at `FLICK_AT` (0.25) or beyond.
A pull: `on('rack', { n: balls })` exactly once (all the balls, one
event), the finger goes dead until it lifts, the knob runs on to the
bottom by itself in `RUN_MS` (90; the notches it passes still click),
rests there `REST_MS` (140), then springs home as now (`leverBack`,
once). A finger lifted short of `FLICK_AT` springs home and nothing
comes down. `FIRST_RACK_MS`, `RACK_EVERY_MS`, `PULLED` and the
one-ball-at-a-time loop are gone. If the table refuses the rack, `sync`
still shows `racked < balls` and the lever can be pulled again. `sync`
taking the lever away mid-pull (not active, coin gone) still drops the
finger and springs home with no rack. The public API is unchanged.
`rules.js` and `table.js` are untouched: `rack(n)` already takes the
whole count, and the `prep` message carries it.

### 31.4 `sounds.js` (worker S)

**`clack(level, size)`: plastic, not glass.** A ball on a hollow moulded
plastic ring: a dull, dry knock. No ringing partials: the present band
tone (partials at 2.32 and 3.9 times, ringing up to 0.64 s) goes. In its
place a short body thump (a damped resonance, about 260 Hz for the
biggest ring to 620 Hz for the smallest cup, gone in 40 to 90 ms), a
click of low-passed noise at the front (under about 2.5 kHz, 10 to 25
ms), and for a hard hit a brief hollow second knock (the wall flexing
back). Louder hits are a little brighter and longer, never ringing.
Measured over `clack(1, 0.5)` rendered offline: nine tenths of the
energy within 120 ms, and the spectrum's centre of gravity below 1.5
kHz. Same arguments, same name.

**`ballsLoad(n)`, new.** The balls let go: a low wooden rumble of balls
rolling on a board that starts at once and swells to the first knock;
the first ball hits the stop (a heavier, lower knock), then each ball
knocks into the one ahead at `loadPlan(n).arrive[k]` (hard wooden ball
on ball: a bright, short clack, each a little different in pitch and
loudness, none ringing), the rumble thinning as fewer are still rolling
and ending with the last knock; a small settling tick or two after.
About 1.7 s for nine. It is the one "long" sound besides the bells.
`ballDown()` stays (one ball coming back to the rack).

### 31.5 `tickets.js` (worker K)

Drawn after the old ticket, not traced from it: buff paper, black
letterpress type and rules, a red serial. Laid out as the reference
(landscape): a stub on the left with ONE POINT set sideways; the body
with a big heavy top line (`TICKET_TITLE` from `name.js`: the only
place it is spelled), two lines NIKOLAUS AMUSEMENT PARK and SEATTLE,
WA, a ruled band reading 1 — ONE POINT — 1, and under it, centred,
THIS TICKET WORTH / ONE POINT IN MERCHANDISE; a stub on the right with
a red six-figure serial set sideways. No year overprint, no signature,
no ticket maker's line.

A ticket comes out of the machine short side first, turned a quarter
turn so that the ONE POINT stub is its top edge and reads left to right
(the body's lettering then runs down the ticket). Portrait, about 84 by
200 px.

`createTicketStrip()` gives `{ el, label, print(count, { onTicket }),
clear(), dispose() }`:
- `el` is the printer: a slot and, hanging from it, the strip. The lead
  appends it as the last child of the result card. It places itself on
  the card's bottom edge, centred, and the strip hangs down from it
  outside the card, over the game, as far as the bottom of the screen
  and past it. It needs the card to be `position: relative; overflow:
  visible` (class `alley-over-card`, styled by this module's CSS).
- `label` is a `<p>` with the count wording, for the lead to place inside
  the card.
- `print`: tickets feed down out of the slot one at a time by the
  existing `printPlan`, the newest at the slot, the first printed at the
  bottom of the strip; `onTicket` per ticket as now. When printing ends
  the strip hangs and sways a little from the slot (not with
  `prefers-reduced-motion`). Nothing of the strip shows above the slot.
- Serials run on from ticket to ticket.

Pure exports: `printPlan`, `countWording`, `PRINT_BUDGET_MS` unchanged;
`ticketText(n)` now gives `{ title, place: [line1, line2], band, worth:
[line1, line2], stub, serial }` with `title === TICKET_TITLE`, `stub`
and `band` `'ONE POINT'`, and `serial` six digits, `ticketText(1).serial
=== '104201'`, running up by one.

### 31.6 Lead

`play.js`: the card gets `alley-over-card`, order title, text, label,
Play again, Leave, printer; the overlay sits the card in the upper part
of the screen so the strip has room. A local `rack` plays
`sfx.ballsLoad(count)`; the lever's help line loses "hold". `view.js`:
when the chute's count goes up by more than one, the new balls roll in
by `loadPlan`, each knocking home at its time.

### 31.7 As built

- Lever plate now reads PULL FOR / NINE BALLS; the help line "Pull the
  lever. Nine balls come down."
- Tickets: the strip is drawn at 84 by 200 and shown 1.25 times larger
  (105 by 250 px a ticket) so the small type can be read; the serial
  reads left to right across the bottom edge. The card's
  `overflow-y: auto` (shared `style.css`) is overridden by
  `.overlay .card.alley-over-card`. The overlay puts the card 13vh from
  the top. With 13 tickets on an 820 by 1180 screen three hang in sight
  and the rest run off the bottom; the page does not scroll and both
  buttons still take a tap.
- Sounds, measured from an offline render at 44.1 kHz: `clack(1, 0.5)`
  has nine tenths of its energy in the first 19 ms, is silent by 57 ms,
  centre of gravity 490 Hz (290 Hz for the biggest ring, 680 Hz for the
  smallest cup). `ballsLoad(9)`: the nine knocks fall within 3 ms of the
  plan; the roll is heard from the start (RMS 0.035 at 50 ms, 0.11 just
  before the first knock, 0.05 half way through the knocks), all over by
  1.7 s. The first build's roll was all but silent until the first knock
  (an exponential fade-in from nothing); it now comes in over 60 ms. The
  roll's bands are 230 Hz and 760 Hz: an iPad's speaker gives little
  below 200 Hz. Nobody has heard any of it yet.

## 32. Sounds after two recordings, a machine-front result panel, tickets that tear off, the menu the other way round

Justin, 2026-12-07: "borrow from" two videos of real machines for the
ball hitting the lane, travelling down it, hitting the ramp, hitting the
board around the cups, and the balls returning and clanking; choose how
to play first and the game second, as Air Hockey does; let the player rip
the tickets off; make the result UI look like the front of the machine
where the tickets come out, with a red, plastic, LED-lit play button.

### 32.1 What the recordings measure (lead)

No audio from the videos is in the game: the recordings are their
makers'. They were measured (spectrum against the room, decay, timing)
and the synthesis is set to the numbers. A: a modern machine, laminate
lane, plastic board, close microphone (19 s). B: an old boardwalk alley
with a wooden lane (75 s).

| Sound | Measured |
| --- | --- |
| Ball put down on the lane (A) | one hard knock, 300 Hz to 2.8 kHz (strongest near 350 Hz and 650 to 1900 Hz), 20 dB down in about 12 ms; lighter, brighter bounces 0.22 s and 0.39 s later (900 to 1900 Hz, 8 ms). On B's wood the same hit reaches 6 kHz and takes 80 to 200 ms to die. |
| Ball rolling down the lane | B: a broad wooden roar 10 to 24 dB over the room from 120 Hz to 6 kHz, strongest 650 Hz to 4 kHz, about 3 s, its level wandering at about 1 to 5 Hz. A: barely over the room, 450 to 1300 Hz. |
| Ball meeting the ramp (A) | a dull low thump, 200 to 650 Hz, nothing above 1.3 kHz, a soft tail of up to 0.6 s. |
| Ball on the board by the cups (A) | a dull knock, 450 to 900 Hz, 20 dB down in 25 ms; heard from the lane end 900 to 1900 Hz, 60 ms; a hollow answer from the plastic at 450 to 1900 Hz for up to 0.4 s as it runs round a cup. |
| Balls coming back (A) | a rattle that builds and stops dead: a roll at 450 to 1300 Hz (strongest near 900 Hz), then about twenty clacks in 0.9 s, 30 to 50 ms apart, each louder than the last; a clack is 900 to 1900 Hz (peak near 1.3 kHz), almost nothing above 2.8 kHz, 20 dB down in 17 ms. |

### 32.2 `load.js` (lead)

The plan is quicker, as the recording: first knock at 520 ms, 380 ms of
it in sight, gaps closing from 95 to 50 ms, still 160 ms after the last.

### 32.3 `sounds.js` (worker S)

- `set(level)`, new: the ball put down on the lane. The knock of the
  table above, then one lighter, brighter bounce 0.2 to 0.24 s later
  (two for a hard one, the second 0.15 s after the first); a soft one has
  none.
- `rolling(level)`, new, continuous: one standing voice. `level` 0 to 1
  is called every frame; 0 fades it out in about 80 ms and frees it. Two
  bands of looped noise, a body at 150 to 600 Hz and the wood at 650 Hz
  to 4 kHz, the level wandering irregularly at 1 to 5 Hz; louder and
  brighter with `level`, changes eased over about 40 ms. Quieter than
  any knock (RMS about 0.07 at full). Silent when sound is off; stopped
  by `quiet()`.
- `thump(level)`: retuned to the ramp row of the table.
- `land(level)` and `clack(level, size)`: retuned to the board row.
  `clack`'s body runs from about 430 Hz (biggest ring) to 950 Hz
  (smallest cup), 20 dB down in 30 to 60 ms, nothing rings.
- `knock(level)`: ball on ball, the clack of the last row; wooden, not
  glassy.
- `ballsLoad(n)`: retuned to the last row: the roll at 300 and 900 Hz,
  the main knocks at `loadPlan(n).arrive` rising in loudness to the last,
  each with one or two quieter rebounds 28 to 45 ms after it, ending
  dead.
- `tear()`, new: a perforation torn: ten to fourteen tiny crackles over
  about 140 ms on a short paper rasp, then a soft flap.
- `button()`, new: a plastic arcade button: a microswitch click on a
  small low thock.

### 32.4 `front.js`, new, and `tickets.js` (worker F)

`createFront({ onAgain, onLeave, onTear, onButton })` gives `{ el,
setResult({ headline, sub }), print(count, { onTicket }), clear(),
dispose() }`. `el` is the result panel: the front of the machine, drawn
in CSS, after the reference photo's lower front (not its lettering or
logo): a painted cabinet face with a yellow trim, a black glass window
with the headline and the line under it glowing, a black door with a
speaker grille and the ticket dispenser at its foot, brushed steel
blocks with barrel locks at the two lower corners. On the right block
the play button: a red translucent plastic lens in a black bezel, lit
from inside by an LED that breathes, lettered PLAY AGAIN; it goes down
and flares when pressed. It is a real `<button>`. On the left block a
small LEAVE button. The ticket count is on the dispenser's plate.

The strip hangs from the dispenser, out of the panel and over the game,
as in 31.5. When printing has ended the strip can be torn off: a finger
takes it and it swings to follow; dragged 36 px or let go after a tap it
tears at the slot (`onTear(count)`), comes away with the finger, and on
release falls off the bottom of the screen turning a little. Enter or
Space on the strip tears it too. `clear()` puts everything back.
`tickets.js` keeps its pure exports and its API, with `onTear` added to
`print`'s options and a `torn` getter.

### 32.5 Menu: the way first, the game second (worker M)

`index.html`, `lobby.js`, `style.css` (Rec Room's own; Air Hockey's
files are not touched). Home asks "How do you want to play?": Two iPads;
One iPad, on your own (the computer at shuffleboard, a high score at the
alley); One iPad, two players (pass and play). Then "Tonight's game":
the four cards; a game that is not played that way is shown disabled
with a stamp saying so. A playable card goes on to the setup that game
and way need, or straight into the game when there is nothing to set
(the alley on one iPad). With Two iPads the games screen also has "Join
a table", since the joining iPad does not choose the game. Back goes one
step. Hosting, joining by code, link or QR, rejoining and the messages
are unchanged.

### 32.6 Lead

`play.js`: the result card is `createFront`; `roll` plays `set`, each
frame `rolling` gets the fastest lane ball's speed on this screen, the
play button and the tear are heard. Tests and the dev pages follow.

### 32.7 As built

- Sounds, measured from an offline render at 44.1 kHz (share of energy
  below 300 Hz, 300 to 650, 650 to 1300, 1300 to 2800, above):
  `set(1)` 4/60/25/11/0, 20 dB down in 18 ms, its bounce done by 0.38 s;
  `thump(1)` 24/76/0/0/0, over by 0.24 s; `land(1)` 0/79/20/1/0;
  `clack(1, size)` 20 dB down in 45 ms, nine tenths of it at 300 to 650
  Hz for the biggest ring and at 650 to 1300 Hz for a cup; `knock(1)`
  0/0/65/35/0, 20 dB down in 14 ms; `ballsLoad(9)` over by 1.15 s, the
  rattle 7/20/44/21/8. `rolling` renders at RMS 0.02 (level 0.3), 0.04
  (0.6) and 0.07 (1), three quarters of it between 650 Hz and 2.8 kHz,
  and is silent within 100 ms of level 0. The first build of `rolling`
  was twice too loud and half hiss above 2.8 kHz at full; `tear` was a
  third as loud as now. Nobody has heard any of it.
- `play.js`: `roll` plays `set` at the ball's speed; `rolling` gets the
  fastest lane ball on this screen every frame, 0 while a menu is open
  and from `backgroundTick`. The panel sits 11vh from the top.
- `tickets.js`: `print` also takes `onPrinted` (the panel shows "tear
  off your tickets" then).
- Menu: the way cards are `way-duo`, `way-one`, `way-pass`; `way-solo`
  and `way-bot` are gone (sections 19 and 24 above name them as they
  were then). Checked in a browser: every path of 32.5 reaches the right
  screen, the alley starts from One iPad, shuffleboard starts from pass
  and play.

### 32.8 The name (lead)

Justin reported the trademark owner's OK on 2026-12-07 and asked for the
machine's logo to read the name. `NAME` in `name.js` changed from
'Alley Roll' to the name, so the marquee (one word either side of the score
window, as `view.js` already splits it), the menu's game card and the solo
result headline all read it. The marquee keeps the room's own lettering:
the words changed, the look did not. `name.js` stays the only file that
spells it, and the tests still scan the others. File names, storage keys
and this document still say "alley". Checked in a browser at 820 by 1180:
the marquee fits, the card and the panel read the name.

### 39.1 The glide to the front: as built (worker S)

At game over the lane is no longer tipped with CSS. Where WebGL2 is there, a GL canvas takes over from the 2D
picture and the camera glides in 1.4 s (ease in-out) from straight above the lane to the front of the machine;
Play again glides back and hands the screen to the 2D canvas. `?gl=0`, no WebGL2, or a failure at start keeps the
old CSS tip (`cabinet.js`, `front.js`), which still works as it did.

Technique: relief projection, not the flat-top fallback. `relief.js` (pure, node-tested in
`tools/recroom-alley-glide-test.mjs`) reads the play picture as an orthographic camera pitched `atan(LEAN)` from
vertical, so the machine is a rigid metric model (lane bed, ramp, lip drop, pit, a 24 degree board, ring walls,
back panel and score glass, hood, rails following the lane's profile). `glide.js` textures every surface by
projecting its position through that play camera into the game's last frame (projective texturing), so the first
frame is the picture, and uses a depth pass from the play camera so a surface the play camera could not see
(behind a ring wall, turned away) gets a painted colour instead. The lens blends orthographic to pinhole while
the pitch, roll, centre and scale are interpolated. The board is built as a believable 24 degree plane whose
projection through the play camera is the drawn (foreshortened) board; the rings are therefore slightly
elliptical in the world.

The front is textured geometry (`frontart.js` paints it with the lane's painters; `cabinet.js` exports
`weatherRed`, `paintTrim`, `paintKick`, `paintWorn`, `paintGlassWear`): lip and posts, panel board, steel
blocks, door and dispenser mouth, bevelled Leave and Play caps, kick plate, worn patch and shadow on a tiling
carpet (`view.js` `bakeBackdrop(w, h, {tile: true})`), dark back wall, light pool. The words (window, plate, button
caps) are dynamic canvases. `front3d.js` is the DOM: invisible real `<button>`s named "Play again" and "Leave"
over the caps (as `games/hoops/result.js`), the layer for the ticket paper, a polite live region.

Tickets: `strip.layout({vw, vh, dpr, slot, floorPx, floor: 'carpet', box})` from the final camera, as hoops;
printing starts on arrival (`scene.onArrive`). `strip.setFloor` and the 2D layers are not used.

Two iPads: each iPad draws what it showed (its half) as the first frame; where the projection falls outside
this screen's picture, the view's own machine bake (`view.machineBake()`) supplies the rest, so the whole machine
is there as the camera rises. A turned table (180 degrees) is a camera roll. Going back, play draws one 2D frame of
the new game and the old picture dissolves into it over the first 40 percent of the glide.

3D calls: `createGlideScene({canvas, lane, geo, bake, size, front})` gives `show`, `hide`, `afterDraw`,
`relayout`, `warm`, `dispose`, `busy`, `state`, `wantsDraw`, `onArrive`. The runner skips its 2D draw while
`wantsDraw` is false. Nothing is drawn once the camera has settled and nothing changes.

### 39.3 Alley: the lock (worker S)

`play.js` subscribes to `tickets.onLock` (only if it is a function) and passes the state to
`front.setLocked(locked, why)`. Locked: both real buttons are `disabled` with `aria-disabled="true"`, the Play again
lamp is off and both caps are dim, a line in the result window says why ('them': "Waiting for the other player to
take their tickets"; 'strips': "The computer is taking its tickets"; 'both': "Tear off both strips to go on") and
the same line is in the polite live region. A restart from the other iPad is still obeyed, and the corner menu
still leaves. Unsubscribed on dispose.
