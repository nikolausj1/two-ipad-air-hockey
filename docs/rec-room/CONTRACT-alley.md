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
  Do not use the words "Skee" or "Skee-Ball" anywhere, and do not imitate that
  brand's script logo.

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
| `troughY` | the strip `troughY <= y <= boardY1` is an open trough worth 10 |
| `glassY` | the score glass is drawn over `0 <= y <= glassY` (`= boardY0`); the back net stands at `y = boardY0` |
| `lipH, lipT` | height of a ring lip above the board, and its thickness |
| `rings` | seven of `{ id, value, cx, cy, R, hole: { x, y, R } }` in this order: `r10`, `r20`, `c30`, `c40`, `c50`, `c100l`, `c100r` |

Ring layout: `r10` is the big ring, `r20` sits inside it, `c30` inside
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
