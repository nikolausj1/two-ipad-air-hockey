# Bowling: interface contract

Game three of Rec Room. There is no PRD: the user answered ten questions on
2026-12-07 and asked for an overnight build. Their answers are section 0. This
file fixes the names and shapes the separately written files share. If
something here is wrong, say so in your report; do not quietly change a shared
name.

## 0. What the user chose

1. On two iPads (and pass and play) **the table turns after every frame**.
2. **Five or ten frames**, chosen at the start. Real scoring: strike and spare
   bonuses, the last frame's extra balls.
3. **Flick plus hook.** The curve of the finger at release puts spin on the
   ball, and the ball bends late.
4. Pins are seen **from above but leaning toward the bowler**, so their bodies
   show: they stand, wobble and fall. (Of the last game they said the cups were
   "too straight down".)
5. The **lane is about two thirds of the width**, with a ball return and the
   edges of neighbouring lanes beside it.
6. **Four ways to play:** two iPads, solo for a high score, pass and play,
   against the computer. Against the computer and solo the table never turns.
7. **Three looks to compare**, switchable: 0 "Fifties" (maple lane with arrows
   and dots, paper scoresheet in grease pencil), 1 "Seventies" (wood lane,
   swirled balls, an early screen scorer with blocky animations), 2 "Cosmic"
   (black light and neon).
8. **All five retro touches:** sweep bar and pinsetter, the ball rolling back up
   the return, strike / spare / turkey animations on the scorer, choose your
   ball colour, foul line light and buzzer.
9. **Gutters only.** No bumpers, no aiming line.

Earlier standing notes from the user that apply: wood and balls must "look
realistic"; things need depth, not flat top-down shapes.

## Rules for everyone

- Plain ES modules, no build step, no dependencies, no image files, no web
  fonts. Code style as in `public/recroom/*.js` (2-space indent, single quotes,
  semicolons, JSDoc on exports, comments that say why).
- Only touch the files your package lists. Do not edit any shuffleboard file,
  any alley file (`public/recroom/games/alley/*`), any Air Hockey file
  (`public/*.js`, `public/index.html`, `public/style.css`, `public/sw.js`,
  `server.js`), or the lead's files below. Ask for a change in your report.
- Do not commit, stage, or run any git command that changes anything.
- Sim, rules, table, throw, bot, cycle and tuning are pure: no DOM, run under
  plain `node`. Tests are `node tools/<name>.mjs`, print `ok` / `FAIL` lines
  and exit 1 on a failure (see `tools/recroom-alley-test.mjs` for the style).
- Art and sound packages may look at their own dev page with headless Chrome
  (section 12). Nobody uses the user's browser or port 8080.
- Do not use the trademark of any bowling company (Brunswick, AMF and so on),
  and do not copy a real scorer's screen. The looks are of an era, not a brand.
- The existing tests must keep passing untouched: `node tools/recroom-smoke.mjs`,
  `recroom-lane-test.mjs`, `recroom-table-test.mjs`, `recroom-bot-test.mjs`,
  `recroom-alley-test.mjs`, `recroom-alley-duo-test.mjs`.

## Files

| File | Owner |
|---|---|
| `public/recroom/games/bowling/tuning.js`, `cycle.js` | lead (written) |
| `public/recroom/games/bowling/sim.js`, `tools/recroom-bowling-test.mjs` | package A |
| `public/recroom/games/bowling/rules.js`, `throw.js`, `tools/recroom-bowling-rules-test.mjs` | package R |
| `public/recroom/games/bowling/view.js`, `theme.js`, `public/recroom/dev/bowling-art.html` (+ `bowling-art.js`), `tools/recroom-bowling-view-check.mjs` | package V |
| `public/recroom/games/bowling/scorer.js`, `public/recroom/dev/bowling-scorer.html` (+ `.js`) | package S |
| `public/recroom/games/bowling/sounds.js`, `public/recroom/dev/bowling-sound.html`, `tools/recroom-bowling-sound-check.mjs` | package C |
| `public/recroom/lobby.js`, `index.html`, `style.css` | package L |
| `public/recroom/games/bowling/table.js`, `tools/recroom-bowling-duo-test.mjs` | package T (after A and R) |
| `public/recroom/games/bowling/bot.js`, `tools/recroom-bowling-bot-test.mjs` | package B (after A and R) |
| `public/recroom/games/bowling/play.js`, `public/recroom/main.js` | lead |

## 1. Frames and units

As in `CONTRACT.md` section 1 and `lane.js`. Positions are **world pixels** in
the **lane frame**: `x ∈ [0, W]`, `y ∈ [0, L]`, `L = 2H + G`. The bowler stands
at `y = L` and rolls toward `y = 0`; "forward" is `-y`; the bowler's left is the
smaller `x`. The bowler's screen is `y ∈ [H + G, L]`, the far screen is
`y ∈ [0, H]`. On one iPad `G = 0`, the world is the reference shape
(820 x 1180 per screen) and the whole lane is drawn at half size.

When the table turns for the other bowler the whole lane frame turns with it
(`lane.js`), so everything in this file is always written from the bowler's
end.

Tuning speeds and accelerations are in reference px (`H = 1180`). The sim
multiplies every acceleration and `stopSpeed` from tuning by `geo.s`
(`H / 1180`). Velocities passed to `shoot` are world px/s as given.

## 2. `tuning.js` (lead, written): read it

```js
export const REF_W, REF_H, LOOKS, BALL_COLORS;
export const TUNING, TUNING_META;
export function sanitizeTuning(obj) -> full tuning object
export function bowlingGeometry(cfg, tuning) -> geo
```

`geo` fields (world px): `W H G L s`; lane `lw x0 x1 cx`; gutters `gw gx0 gx1`
(outer edges, where the kickbacks stand beside the deck); sizes `r` (ball
radius), `pr` (pin belly radius), `pbr` (pin base radius), `ph` (pin height,
and the length of a fallen pin), `sp` (pin spacing), `rowGap`; far end `maskY`
(the masking unit covers `y < maskY`), `deckY0` (back edge of the pin deck; the
pit is `maskY..deckY0`), `backY`, `headY`, `sweepY` (where the sweep bar comes
down), `pins: [{id, x, y}]` (the ten spots, id 1 the head pin, 7 back left, 10
back right), `scorer: {x, y, w, h}`; bowler's end `foulY`, `arrowsY`, `dotsY`,
`approach`, `ret: {x, y0, y1, step, trackX}`, `rackSlots: [{x, y}]` (six, slot 0
nearest the bowler); and for `flick.js`: `nearFoulY holdMinX holdMaxX holdMaxY
homeX homeY`.

`tuning.look` is 0, 1 or 2. `tuning.viewTilt` is how far up the screen (toward
`-y`) a unit of height is drawn: a standing pin's head is drawn
`ph * viewTilt` beyond its base. It is the view's only; the sim is flat.

## 3. `sim.js` (package A)

Pure and deterministic: only `+ - * /` and `Math.sqrt`, `Math.ceil`,
`Math.abs`, `Math.min`, `Math.max`, in a fixed order, pins in id order. No
`Math.sin/cos/atan2/pow/random`, no `Date`. Two iPads run the same roll from
the same state and must end bit-identical.

```js
export const DT = 1 / 120;
export const DROP_S = 0.3;        // how long a pin or ball is shown falling into the pit
export const SETTLE_MAX_S = 6;    // after the ball has gone, the longest the pins may take to rest
export const PIN = { GONE: 0, UP: 1, DOWN: 2 };
export const BALL = { LANE: 1, GUTTER: 2, PIT: 3 };
export function createSim(cfg, tuning) -> sim
```

| Member | Meaning |
|---|---|
| `geo` | `bowlingGeometry(cfg, tuning)` |
| `tick` | steps taken |
| `ball` | `null` or `{ x, y, vx, vy, spin, st, t, side }`. `(x, y)` is where it touches the lane. `spin` is -1..1, positive bends toward `+x`. `side` is -1 / 1 in a gutter. `t` is seconds in its state. |
| `pins` | always ten, id order: `{ id, x, y, lx, ly, st, off, ... }`. `(x, y)` is the **base** on the deck. `(lx, ly)` is the lean: the head's horizontal offset from the base divided by `ph`, length 0 (upright) to 1 (flat). `st` is `PIN.*`. `off` is 0, or seconds since it went over the back edge into the pit (it is drawn falling for `DROP_S`, then `GONE`). |
| `moving` | a ball exists, or a pin is not at rest |
| `shoot({x, y, vx, vy, spin})` | put the ball down. Speed capped at `maxSpeed * geo.s`, spin clamped. Returns the ball. Ignored (returns null) while a ball exists. |
| `step()` | advance `DT`; returns the events array (reused next call) |
| `rack(ids?)` | stand pins on their spots, at rest: all ten, or only the listed ids (the rest `GONE`) |
| `sweep()` | every pin that is not standing becomes `GONE`. Standing pins stay where they stand, made upright and still. |
| `standing()` | ids of the pins that are `UP` (new array) |
| `clear()` | remove the ball; pins untouched |
| `setConfig(cfg, tuning)` | new geometry and tuning. Only called at rest. Standing pins go to their spots. |
| `getState()` / `setState(s)` | plain JSON, everything needed to continue bit-identically (tick, ball, pins with all their private fields, the settle clock) |

Events from `step()` (speeds are closing speeds, world px/s; leave out contacts
too soft to hear):

| Event | When |
|---|---|
| `{type:'hit', pin, speed}` | the ball strikes a pin |
| `{type:'clack', a, b, speed}` | pin against pin |
| `{type:'wall', who:'ball'\|'pin', id, speed}` | against a kickback, a gutter wall or the pit cushion |
| `{type:'gutter', side}` | the ball drops into a gutter |
| `{type:'pit', speed}` | the ball reaches the pit |
| `{type:'fall', pin}` | a pin goes over for good |
| `{type:'off', pin}` | a pin leaves the deck into the pit |
| `{type:'gone'}` | the ball is removed |
| `{type:'rest'}` | this step everything became still (once per ball) |

### The model

The ball: a disc of radius `r` and mass `ballMass` (a pin is 1). On the lane it
slows by `laneFriction` and hooks: with `u` the share of the way from the foul
line to the head pin (0..1, clamped), grip is
`hookEarly + (1 - hookEarly) * u * u`, the sideways acceleration is
`hookAccel * spin * grip`, and spin fades by `hookDecay * grip` per second. So
the ball bends late. When its centre passes a lane edge (`x0` / `x1`) anywhere,
it drops into that gutter (`BALL.GUTTER`): it runs along the gutter's centre
line at its forward speed (with `gutterDrag`), touches no pin, and reaches the
pit. A ball whose centre passes `deckY0` is in the pit (`BALL.PIT`, event
`pit`): it is shown for `DROP_S` then removed (`gone`). A ball that stops on the
lane or deck (below `stopSpeed`) is removed too (`gone`); `minShotSpeed` is
tuned so a thrown ball always reaches the deck, and the test checks it.

A pin: a base point that slides on the deck, and a lean vector for its top.
- Standing (`UP`): against the ball it is a circle of radius `pr` (the ball's
  equator meets the belly); against another standing pin a circle of radius
  `pr`. A blow that changes the base's velocity by `dv` leaves the top behind:
  the lean rate changes by `-topLag * dv / ph`. Sliding friction (`pinSlide`)
  slows the base and, by the same rule, throws the top forward. While the
  lean's length is under `tipLean` the pin rocks back upright as a damped
  spring (`wobbleHz`, `wobbleDamp`): this is the wobble the user asked to see.
  Past `tipLean` it accelerates over (`fallRate`); at length 1 it is `DOWN`
  (event `fall`). A standing pin whose base leaves the lane surface (past
  `x0` / `x1`) goes over at once.
- Leaning and fallen pins collide as a capsule from the base to
  `base + lean * ph`, radius about `0.85 * pr`. A fallen pin (`DOWN`) is a rigid
  body in the plane: it slides (`downSlide`), turns about the vertical
  (`yawDamp`), and knocks other pins. Turn the lean vector with a first-order
  update and renormalise with `sqrt`: no trigonometry.
- Beside the deck the gutters are flat for pins: a pin slides across them and
  bounces off the kickbacks at `gx0` and `gx1` (`wallRest`) back into the
  others. This is where real pin action comes from: keep it lively.
- A pin whose base passes `deckY0` falls into the pit (`off`, then `GONE` after
  `DROP_S`). Fallen pins that slide forward onto the lane stay as dead wood.
- Restitutions: `pinRest` (ball and pin), `pinPinRest`.

Rest: once the ball has gone and every pin has been slower than `stopSpeed`
(and its lean rate small) for 0.25 s, the sim is at rest: velocities zeroed,
every pin leaning less than `tipLean` made upright, event `rest`, `moving`
false. `SETTLE_MAX_S` after the ball has gone, rest is forced: a pin leaning
past `tipLean` goes `DOWN`, the others stand.

Sub-step so nothing tunnels at `maxSpeed` (see how `alley/sim.js` cuts a step).

### What the test must show (`tools/recroom-bowling-test.mjs`)

At `{W: 820, H: 1180, G: 0}` and `G: 83`, with a small LCG for sweeps:

1. Geometry is sane: pins inside the lane, triangle in front of `deckY0`, ball
   fits the gutter, six rack slots inside the bowler's screen.
2. Determinism: the same shot twice ends with equal `JSON.stringify(getState())`;
   a `getState` / `setState` round trip in mid-roll continues identically.
3. Every roll in every sweep comes to rest within 9 s of sim time; no NaN; no
   pin ever outside the kickbacks; a 6-second roll steps in well under 50 ms.
4. **Pocket hits** (the ball arriving between pins 1 and 3, or 1 and 2, at a
   small angle, over a range of speeds): mean pinfall at least 8, strikes in
   25% to 75% of them.
5. **Nose hits** (dead on the head pin): mean at least 7, fewer strikes than
   the pocket, and at least one split left somewhere in the sweep.
6. **Thin hits** (grazing an outside pin): 1 to 4 pins.
7. Over all sweeps at least seven different pin counts occur: it is not all or
   nothing.
8. A gutter ball scores nothing and raises `gutter` then `pit`.
9. Hook: a full-spin ball thrown straight at half speed is 0.25 to 0.8 lane
   widths to the side of a no-spin ball when it reaches the head pin's `y`,
   and under 35% of that at half way.
10. A second ball: after `sweep()` the standing pins are where they stood; one
    ball at a lone pin knocks it down; a ball that misses leaves it.
11. The slowest allowed throw (`minShotSpeed * geo.s`, straight) reaches the deck.
12. Half-size world (`H: 590`, speeds halved) gives the same pin counts.
13. Wobble: a light graze can leave a pin rocked (lean above 0 for a while)
    that ends standing.

Tune `TUNING`'s pin and ball numbers to meet these; put the tuned values in a
`TUNED` object at the top of the test (merged over `TUNING`) and list them in
your report. The lead copies them into `tuning.js`. Add `--sweep` to print the
distribution tables.

## 4. `cycle.js` (lead, written): read it

`cyclePlan('spare' | 'rack')` and `returnPlan()` give times in ms; `CALL_MS`,
`SPIN_MS`. The table changes the sim at `clearAt` (`sim.sweep()`) and, for
`'rack'`, at `downAt` (`sim.rack()`). The view draws the machine from the same
plan and the sounds follow it.

## 5. `rules.js` (package R)

```js
export const FRAME_CHOICES = [5, 10];
export const DEFAULT_FRAMES = 10;
export function createMatch({ players = 2, frames = 10, firstSeat = 0 }) -> match
```

| Member | Meaning |
|---|---|
| `players` `frames` `first` | as given (`players` 1 or 2) |
| `turn` | seat to bowl (always 0 with one player) |
| `frame` | 1..frames: the frame the seat on turn is in |
| `ball` | 1, 2 or 3: which ball of that frame comes next |
| `count` | deliveries made so far, both seats |
| `fresh` | the next ball is at a full rack |
| `over`, `winner`, `tie` | `winner` is a seat, or null (a tie, or one player) |
| `scores` | `[a, b]`: running totals, pins plus the bonuses already earned |
| `colors` | `[i, j]`: each seat's ball colour, 0..5 (defaults 0 and 1); `setColor(seat, i)` |
| `max` | `frames * 30` |
| `roll(pins, foul = false)` | one delivery by the seat on turn. `pins` is how many fell (clamped to what stood). A foul counts 0. Returns the result below and moves on. |
| `sheet(seat)` | `[{ marks: string[], cum: number\|null }]`, one per frame. Marks: `'X'`, `'/'`, `'-'` (none), `'F'` (foul), `'1'`..`'9'`. `cum` is the running total once that frame's bonus is known, else null. |
| `getState()` / `setState(s)` / `reset({ firstSeat, frames })` | plain JSON |

`roll` returns `{ seat, frame, ball, pins, foul, mark, streak, frameDone,
rerack, next, over }`:
- `mark`: `'strike'`, `'spare'`, `'foul'`, `'miss'` (no pins) or `'open'`.
- `streak`: strikes in a row by this seat including this one (0 if not a
  strike). The last frame's extra strikes count.
- `frameDone`: that seat's frame is finished.
- `rerack`: the next delivery needs ten new pins. True when the frame is done;
  after a strike or spare in the last frame with a ball still to come; and
  after a **foul on a first ball** (real rule: the pins are respotted and the
  second ball is at all ten; ten then is a spare).
- `next`: the seat that bowls next. Two players alternate **every frame**.
- Last frame: a strike earns two more balls, a spare one. After a first-ball
  strike a second ball that is not a strike leaves its pins for the third.
- The second seat always finishes its last frame. Higher total wins; equal
  totals are a tie.

Test (`tools/recroom-bowling-rules-test.mjs`): perfect game 300 (and 150 over
five frames), all spares with a 5 first = 150, all gutters 0, a known mixed
game checked frame by frame against hand-worked cumulative totals, fouls
(first ball, second ball, last frame), `sheet` marks and `cum` nulls while a
bonus is pending, `rerack` and `fresh` at every step of the last frame's seven
shapes, turn order for two players, state round trip in mid-game.

## 6. `throw.js` (package R)

```js
export function createThrow({ geo, tuning, onHold, onShot, onCancel }) -> thrower
```

The same members as `createFlick` in `public/recroom/flick.js` (`enabled`,
`held`, `x`, `y`, `down`, `move`, `up`, `cancel`, `setGeo`), so
`bindFlickPointer` drives it. Build it around `createFlick` (import it; do not
edit `flick.js`): keep your own record of the finger samples beside it, and
when the flick reports a shot, call `onShot({ x, y, vx, vy, spin, foul })`.

- `spin`: the finger's change of direction over the stroke. Fit the direction
  of travel over the last `flickWindowMs` and over an earlier stretch (about
  90 to 240 ms before release); with both as unit vectors,
  `d = late.x - early.x`; under `spinDead` it is 0, otherwise
  `spin = clamp(spinGain * (d -/+ spinDead), -1, 1)`. A stroke too short to have
  an earlier stretch is a straight ball. So a finger that curls toward `+x` as
  it lets go sends a ball that goes on bending toward `+x`.
- `foul`: `tuning.foulOn` is 1 and the ball left because the finger crossed
  the foul line still down (the flick released it in `move`, not in `up`).
- The caller has already scaled `flickGain`, `maxSpeed` and `minShotSpeed` to
  the screen.

Test it in the rules test file: a straight stroke gives spin 0, strokes curling
each way give spins of the right sign that grow with the curl and cap at 1, a
stroke over the line fouls only when `foulOn`, a lift before the line never
fouls, a slow release is cancelled.

## 7. `table.js` (package T, after A and R)

One device's copy of the game: turn flow, the host / guest messages, the
pinsetter's timing and the spin, with no DOM. Read `alley/table.js` first: keep
its handling of `cfg`, `state`, `calib`, `sync`, `again`, the spin and its delay,
`requestCfg`, `setView`, `resync`, `onPeer`. **Do not** copy its driver /
follower lockstep: bowling has one ball at a time, so each device simply runs
its own copy of a roll and the host's count is final.

```js
export function createBowlingTable({ mode, cfg, tuning, view, players, frames,
  botSeat, turns, send, rtt, peerPresent, random, now, on }) -> table
```

- `mode`: `'solo' | 'host' | 'guest'`. `players`: 1 or 2 (two iPads: always 2).
  `botSeat`: 1 or null. `turns`: the table turns to face each bowler (two
  iPads, pass and play); false against the computer and alone.
- The authority is the host, or the only iPad. A guest is seat 1.
- Members: `mode sim match lane cfg tuning epoch phase facing spinning calibOn
  lastTick still` (`still`: `!turns`), `cycle` (null or `{ kind, plan, t0 }`,
  `t0` on this device's clock), `last` (the last result, below, or null),
  `localSeat()`, `canRoll(seat?)`, `roll(shot, seat?)`, `setBall(colour, seat?)`,
  `again(opts?)`, `tick(now)`, `onMessage`, `onPeer`, `sync`, `resync`,
  `applyState`, `stateMsg`, `requestCfg`, `setView`, `setCalib`.
- Phases: `'roll'` (the seat on turn may throw), `'run'` (ball and pins
  moving), `'cycle'` (the pinsetter), `'spin'`, `'over'`.

Flow on the authority:
1. `roll(shot)` in `'roll'`: `sim.shoot`, phase `'run'`, event `roll`, message
   `roll`. If `shot.foul`, event `foul`.
2. Each `tick` steps the sim in real time (fixed `DT`, at most 3 s made up
   after a hidden tab) and passes its events on.
3. On `rest`: the pins that fell are those that stood before the ball and do
   not stand now. `res = match.roll(fell, foul)`. `last = { ...res, gutter }`
   (`gutter`: the ball went in a gutter). Event `result`. The cycle is
   `'rack'` when `res.rerack` or nothing is left standing, else `'spare'`.
   Phase `'cycle'`, event `cycle`, message `state`.
4. In `'cycle'`: at `plan.clearAt` call `sim.sweep()` (event `cleared`); for
   `'rack'` at `plan.downAt` call `sim.rack()` (event `set`). At `plan.total`:
   `over` if the match is over (event `over`); else if `turns` and the next
   seat is not the one the table faces, `'spin'` (then `'roll'`, event
   `turn`); else `'roll'` (event `turn`). A `state` message at each change.
5. `again({ frames })`: a new match; the seat that bowled second goes first.

A guest:
- Its own throw: same as step 1 and 2 locally, and the `roll` message goes to
  the host. Then it waits for the host's `state`.
- The host's `roll` message: shoot the same ball and run it.
- A `state` while its own pins still move is held until they rest (at most
  1500 ms), then adopted whole (`sim.setState`, `match.setState`, phase,
  cycle with `t0 = now - elapsed`, spin). It raises the events the host raised
  (`result`, `cycle`, `turn`, `over`, `restart`) from what changed.
- In `'cycle'` it makes the same `sweep` / `rack` calls at the same plan times,
  so its picture never waits on the link.
- If its sim has rested and no `state` has come for 1500 ms it sends `sync`
  (again every 1000 ms).

The host takes a guest's `roll` only when `phase === 'roll'`, the turn is seat
1, and `msg.e === epoch && msg.n === match.count`; otherwise it answers with
`state` and the guest's ball goes back to its hand.

Messages (`t`): `cfg` `{ game: 'bowling', W, H, G, tuning }`, `state`
`{ epoch, phase, facing, match, sim, last, cycle: { kind, elapsed } | null,
spin, calib }`, `roll` `{ e, n, x, y, vx, vy, spin, foul }`, `ball`
`{ e, seat, c }`, `sync`, `again` `{ e, frames? }`, `calib` `{ on }`. The shell
keeps `bye`; the transport keeps `hello`, `welcome`, `full`.

Events (`on(type, data)`): `cfg`, `cancelInput`, `notice {text}`, `calib {on}`,
`roll {seat, local}`, `foul {seat}`, every sim event with `seat` added,
`result` (the `last` object), `cycle {kind, plan}`, `cleared`, `set`,
`turn {seat}`, `spin {durMs, delayMs}`, `over {winner, tie, scores}`, `restart`,
`ball {seat, c}`.

A guest also raises `adopt` after every `state` it takes, whatever changed.

`canRoll(seat)`: phase `'roll'`, that seat's turn, this device may throw for
it (solo: either seat, the runner keeps the person's finger off the
computer's turn, so the table does nothing with `botSeat` beyond keeping it;
host: 0; guest: 1 and the host is present), no calibration showing. In solo
`seat` defaults to `match.turn`, on two iPads to `localSeat()`. `roll(shot,
seat)` and `setBall(colour, seat)` take the same default. `setBall` is allowed
in any phase: the authority sets `match.setColor`, raises `ball` and tells the
other device; a guest sets its own copy, raises `ball` and sends `ball` to the
host.

New geometry or tuning (`requestCfg`) is applied only in `'roll'` or `'over'`.
A null world in `requestCfg(null, tuning)` keeps the world last asked for, so a tuning
change never undoes a resize that is still waiting for an idle table.

Test (`tools/recroom-bowling-duo-test.mjs`, in the style of
`recroom-alley-duo-test.mjs`): two tables joined by a queue with a fake clock
and adjustable delay. A whole five-frame match with each seat throwing ends
with equal sims, matches and phases on both; the table faces the right seat
each frame; a guest roll out of turn is refused and put right; a `state` lost
is recovered by `sync`; a guest that joins mid-cycle and mid-spin lands in
step; `again` from either side; a cfg change mid-roll waits; solo with one
player, with two (pass and play, turning) and with a bot seat (not turning).

## 8. `bot.js` (package B, after A and R)

```js
export function chooseShot({ geo, tuning, standing, level, random }) -> { x, y, vx, vy, spin }
```

`standing`: `[{ id, x, y }]` (the sim's standing pins). `level`: `'easy' |
'medium' | 'hard'`. Velocities in world px/s. Aim for the pocket at a full
rack and for the key pin of what is left at a spare, then add error in aim,
speed and (hard only) a little hook. Calibrate with the sim and the rules:
over 200 ten-frame games the mean score is 85 to 115 on easy, 135 to 165 on
medium, 185 to 215 on hard, and hard never averages above 230. The test prints
the means and fails outside those bands.

## 9. `view.js`, `theme.js` (package V)

```js
export function createView({ geo, tuning }) -> view
view.setGeo(geo, tuning)            // also when only tuning.look changed
view.drawBackdrop(ctx, pxW, pxH)    // device pixels, identity transform: the room around the lane
view.draw(ctx, model)               // lane transform already applied by the caller
view.drawSeamTarget(ctx, cfg)       // room transform applied; a ring and a cross on the seam (see alley/view.js)
view.dispose()
```

`theme.js` exports `LOOK[0..2]` (palettes, fonts from what an iPad has) and
`BALLS[look][0..5]` (six ball colours per look: base, dark, light, swirl).

The model (one object reused every frame):

| Field | Meaning |
|---|---|
| `nowMs` | the frame's time |
| `ball` | `sim.ball` or null |
| `ballColor` | colour index of the ball in play or in the hand |
| `hand` | `{x, y}` or null: the ball under a finger on the approach |
| `pins` | `sim.pins` |
| `cycle` | null or `{ kind, t, plan }`: the pinsetter, `t` ms into the plan |
| `ret` | null or `{ t, plan, color }`: the ball coming home, `t` ms since it reached the pit |
| `rack` | `{ colors: [0..5], away: index\|-1, pick: index }`: slot `i` holds colour `colors[i]`; `away` is the colour out on the lane (its slot is empty); `pick` is the bowler's colour (marked on the rack while it is their turn) |
| `canRoll` | the bowler may throw now (the approach invites a touch) |
| `foulT` | ms since a foul, or -1: the lamps at the foul line flash for about 1.2 s |
| `scorer` | the scorer model of section 10, passed to `scorer.draw` |
| `call` | null or `{ kind, t }`: the big call, passed to `scorer.drawCall` over the lane |
| `callFlip` | draw the call turned half round (the watcher's screen) |

What it draws, far end to near: the masking unit (a frame in the look's style;
`scorer.draw(ctx, geo.scorer, model.scorer)` fills it), the pit (dark, with a
cushion), the pin deck with its spots, the kickbacks, the lane (boards running
its length, arrows at `arrowsY`, dots at `dotsY`, a gloss), the gutters as real
channels with depth, the foul line and its two lamps, the approach, the ball
return (a hood at `ret.y0`, the rack with six balls, the returning ball rolling
out), the strips outside the gutters (capping, the return track's cover on the
right, the edge of a neighbouring lane each side). Then, sorted far to near:
pins and ball with soft shadows.

Pins: a body of revolution drawn along its axis. The axis on screen runs from
the base `(x, y)` to `(x + lx * ph, y + ly * ph - sqrt(1 - |l|^2) * ph * viewTilt)`:
a standing pin leans away from the bowler, a fallen one lies on the deck, and
everything between is the fall. Draw the profile (base, belly, neck, head, with
the neck stripes) as shaded discs along that axis or better. A pin with `off`
shrinks and darkens into the pit. In a cycle: standing pins rise into the
table between `liftAt` and `liftedAt` and come back between `setAt` and
`downAt` (scale and shadow tell height); in `'rack'` ten new pins come down on
`geo.pins`; fallen pins ahead of the sweep bar are pushed along by it between
`backAt` and `clearAt`; the sweep bar comes down at `sweepY` and rides back to
the pit and forward again.

The ball: a sphere touching the lane at `(x, y)`, so its centre is drawn
`r * viewTilt` beyond that; it turns as it rolls (finger holes or the swirl
come round) and sits lower and darker in a gutter.

Looks: 0 warm maple and pine, cream and turquoise mid-century masking unit,
black rubber and deep-coloured balls, white pins with two red neck stripes.
1 amber wood, harvest gold / orange / brown stripes, marbled swirl balls.
2 black light: near-black lane with glowing edges and arrows, violet-white
pins, neon balls, running lights in the gutters. Every look keeps the lane
readable: pins and ball must stand out.

Static parts are cached per geometry and look (see how `alley/view.js` caches
to offscreen canvases and what it costs at `dpr` 2 on two iPads: each screen
shows half the world). 60 fps on an iPad with ten pins moving.

`dev/bowling-art.html`: the three looks side by side on fake states (a full
rack with a ball in the hand, a ball in mid-lane, a hit with pins flying
(hand-made leans), a spare cycle and a rack cycle scrubbed by a slider, the
ball returning). `?look=N&scene=name&t=ms` shows one, for screenshots.

`tools/recroom-bowling-view-check.mjs`: runs every draw call against a
recording fake context under node and fails on a throw or a NaN argument (see
`tools/recroom-alley-view-check.mjs`).

Until package S delivers, import `scorer.js` if it exists; the lead will make
sure both are present before integration. Write against section 10.

## 10. `scorer.js` (package S)

```js
export function createScorer() -> scorer
scorer.draw(ctx, rect, model)       // the scoresheet inside rect (lane coordinates)
scorer.drawCall(ctx, rect, call)    // the big call centred in rect: { kind, t, look, nowMs }
scorer.dispose()
```

`model`: `{ look, nowMs, frames, players, sheets: [sheet0, sheet1?], names:
[string, string?], scores: [a, b], turn, frame, ball, call: null | { kind, t } }`
where a sheet is `match.sheet(seat)`.

Text is drawn upright in the lane frame (it reads for the bowler). `rect` at
full size is about 820 x 142 px and on one iPad half that: the bowler on turn
gets a full row of frame boxes (marks and running total), the other player a
slimmer row or a total. It must read at half size: check it.

- Look 0: a paper scoresheet under the lamp of an overhead scoring table:
  printed grid, names and marks in grease pencil (hand-drawn strokes, a strike
  as a filled X box, a spare as a slash), slightly uneven.
- Look 1: an early colour screen scorer: black glass, chunky pixel type,
  scanlines, a slow phosphor glow.
- Look 2: neon tubes and LED dots on black.

`drawCall` kinds: `'strike'`, `'double'`, `'turkey'`, `'spare'`, `'gutter'`,
`'foul'`, `'split'`. About `CALL_MS` (2200 ms) long, `t` is ms since it began;
after that draw nothing. Each look animates them in its own way: look 0 a
rubber stamp or a grease-pencil flourish; look 1 blocky pixel animations of the
era (pins bursting, a turkey strutting across for three strikes in a row, a
ball dropping in a gutter); look 2 neon signs flickering on. Original drawings
only. The same call also shows small on the sheet (`model.call`).

`dev/bowling-scorer.html`: the three looks at full and half size on a sample
game in progress (two players, strikes, spares, a foul, an open last frame),
and buttons that play each call. `?look=N&call=kind&t=ms&half=1` shows one,
for screenshots.

## 11. `sounds.js` (package C)

```js
export function createBowlingSounds(audio) -> sounds
```

`audio` is the shell's `createAudio()`: play into `audio.output` (`{ ctx, out }`,
or null until sound is unlocked: then every call is a silent no-op). Read
`alley/sounds.js` for the house rules (layered synthesis, voice caps, never
throws) and follow them.

| Call | Heard |
|---|---|
| `rolling(level)` | every frame, 0..1: the ball's roll on wood, low and steady; 0 stops it |
| `release(level)` | the ball set down on the lane: a soft thud |
| `hit(level)` | the ball into the pins: the crash. The loudest thing in the game; build it from many wooden knocks over a body thump |
| `clack(level)` | pin against pin: hollow wood |
| `wall(level)` | a pin or ball on a kickback: a duller thump |
| `fall()` | a pin going down on the deck |
| `gutter()` | the ball dropping into the gutter and running along it |
| `pit(level)` | the ball into the pit cushion |
| `cycle(plan)` | the pinsetter for one cycle: motor, the sweep's travel, the table's clunks at the plan's times |
| `returnBall(plan)` | the ball coming home: a far rumble under the lane from `underAt`, louder to `showAt`, a knock against the rack at `total` |
| `buzzer()` | the foul buzzer |
| `call(kind, look)` | strike / double / turkey / spare / gutter / foul / split: look 0 a bell and nothing electronic, look 1 square-wave fanfares of the era, look 2 synth sweeps |
| `pick()` | a ball chosen on the rack |
| `win()` / `lose()` | the end of a match |
| `quiet()` | stop everything at once |

`dev/bowling-sound.html`: a button for each (see `dev/alley-sound.html`).
`tools/recroom-bowling-sound-check.mjs`: every call against a fake
`AudioContext` under node, no throw, no NaN in a scheduled value (see
`tools/recroom-alley-sound-check.mjs`).

## 12. Looking at your own drawing

```bash
cd public && python3 -m http.server <your port> >/dev/null 2>&1 &
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
  --window-size=820,1180 --virtual-time-budget=3000 \
  --screenshot=<scratch>/shot.png "http://localhost:<your port>/recroom/dev/<page>.html?..."
```

Ports: V 8191, S 8192, C 8193. Then read the PNG and judge it as the user
would. Stop your server (`pkill -f "http.server <your port>"`) before you
report. Write screenshots under the scratch directory your brief names, never
in the repo.

## 13. `lobby.js`, `index.html`, `style.css` (package L)

- `GAMES` gains `'bowling'`; its card is enabled and loses "Coming soon".
  Bowling is offered for every way (two iPads, on your own, pass and play).
- Setup for bowling: a "Frames" choice, 5 or 10 (`#setup-frames`, buttons with
  `data-frames`), instead of "First to". On your own it also asks "Play":
  "For a high score" or "The computer" (`#setup-solo`, `data-solo="score|bot"`),
  and shows the level row only for the computer. Two iPads: Host / Join as now,
  with the note reading "The host's choice of frames is the one used."
- Settings gain `frames` (5 | 10, default 10) and `bowlSolo` (`'score' | 'bot'`,
  default `'score'`), sanitised and saved like the rest.
- The session for bowling: `{ mode, transport, code, gapMm, target, game:
  'bowling', bot: level | null, pass: boolean, frames }`. `bot` only on your own
  against the computer; `pass` only for one iPad, two players. A guest's
  session is as now (the host's `cfg` names the game).
- The other games' sessions and screens are unchanged; the session object gains
  `pass: false` and `frames` for them too, which they ignore.
- `index.html`: the bowling card's stamp hidden, the setup controls above, and
  in the pause menu a new `<button id="m-look" class="btn hidden" type="button">Look</button>`
  after `m-tune`. Nothing else in the menu changes.
- "One iPad, on your own" card text: "Play the computer, or go for a high score."

## 14. `play.js` and `main.js` (lead)

`games/bowling/play.js` exports `createPlay(o)` with the members
`alley/play.js` has (`frame`, `backgroundTick`, `resize`, `restart`,
`setTuning`, `resetTuning`, `requestCfg`, `setCalib`, `underWay`, `onMessage`,
`onPeer`, `sync`, `resync`, `applyState`, `clearBest`, `best`, `tuning`,
`tuningMeta`, `lastTick`, `dispose`) plus `cycleLook()` and `lookName`.
`main.js` starts the runner the session's game names and gives it `frames`,
`bot` and `pass`.

## 15. After the first build (2026-12-08)

- The masking unit is painted after the pins, ball, sweep and table: anything in the pit goes
  under its lower edge. Only the call panel is above it.
- The ball rack is a queue. `model.rack.colors` is the order along the rack, slot 0 nearest the
  bowler; the runner moves a thrown ball's colour to the last place (by the hood) and the view
  eases each ball to its place. The order is cosmetic and is not sent between the iPads.
- The scorer reads for the bowler: with two iPads its "You" is the seat the table faces,
  whichever device draws it. The small totals board is worded for its own screen.
- With two iPads a guest whose saved ball colour is the host's takes the next one along.
- Pins in the pit stay between the kickbacks (both ends).


## 16. The lane in perspective (2026-12-08)

The game underneath is unchanged: top-down, lane coordinates, the same sim and netcode. Only the
drawing and the touch mapping know about any of this.

- **Far screen.** With `perspTaper` under 1 the view draws lane y in [0, H] through one projection
  (`project()` in view.js): `t = H - y`, `s = 1 / (1 + t / D)`, `X = cx + (x - cx) * s`,
  `Y = Yh + (H - Yh) * s`, where `D = tB * sB / (1 - sB)`, `Yh = H - k0 * D`, `sB = perspTaper`,
  `k0 = perspStretch`, `tB = H - geo.backY`. At the seam it is the identity. `perspTaper = 1` is
  the flat lane, drawn exactly as before (`viewTilt` and `deckDepth` apply only there).
- **Above the floor's far edge** come the pit, a wall of masking units and the scorer across the
  top (`scoreFrac` of H), none of them warped.
- **Pins** are `pin3d.js`: a solid of revolution drawn for the camera's pitch at that row
  (`pinView('pitched', k0, s)`), `pinHero` larger than true. A pin in motion gets a cheaper
  drawing; at most two new resting poses are built per frame (`beginFrame`).
- **Bowler's screen.** `nearLean` widens the lane toward the bowler: a lane point (x, y), y > H,
  is drawn at `cx + (x - cx) * nearScale(geo, tuning, y)` with y unchanged. `nearScale` lives in
  tuning.js and is the one rule: the view draws with it and play.js turns touches back with it
  (`trueX`), so the ball in the hand is under the finger. It applies only when perspective is on.
- The floor of each screen is baked flat and warped once, row by row, into a layer per screen.
- It is drawn for the bowler. The watcher at the far end sees the same picture upside down.

## 17. House balls, the early turn, calls for both readers (2026-12-09)

Asked for by the owner after playing the perspective build. Files and owners are in 17.7.

### 17.1 The balls are house balls with weights
- `tuning.js` exports `BALLS`, one entry per ball index 0..5 (the index is also the colour index
  everything already uses): `[{lb: 8}, {lb: 8}, {lb: 12}, {lb: 12}, {lb: 16}, {lb: 16}]`, and
  `ballSpec(i, tuning)` returning `{ lb, mass, speed, hook }`, three multipliers of what the
  12 lb ball does: `mass` multiplies `tuning.ballMass` wherever the ball meets a pin, `speed`
  multiplies the flick gain and the speed caps (a lighter ball is thrown faster), `hook`
  multiplies `tuning.hookAccel`. The 12 lb ball is exactly 1, 1, 1: today's ball. An index out of
  range is the 12 lb ball.
- The trade: light is fast and hooks most but deflects and carries worst; heavy is slow, hooks
  least and carries best. All three must be playable; none is simply best.
- `sim.shoot({ x, y, vx, vy, spin, ball })`: `ball` is the index (missing: 12 lb). The sim keeps
  `ball` on the ball object and applies `mass` and `hook`. It does not apply `speed`: the runner
  (finger) and the bot scale their own release speed. Still deterministic.
- The seat's current ball is `match.colors[seat]`, as before. The roll message carries it (`b`),
  and the receiver sets `match.colors[seat]` before it shoots, so both sims use the same ball.
- The bot chooses a ball as well as a shot.

### 17.2 The bowler takes a ball from the rack
- There is no ball waiting on the approach at the start of a turn or after a throw. The bowler
  puts a finger on a ball in the rack: it is then in the hand, under the finger (17.1's index
  becomes `match.colors[seat]`, by `table.setBall`). Without lifting, the finger can carry it to
  the approach and flick: one gesture. Lifting without a flick sets the ball down where it is, if
  that is on the approach; anywhere else it goes back to its place on the rack. A ball set down on
  the approach is picked up again by a touch on the approach, as before. A touch on another rack
  ball swaps: the one set down goes back to its place.
- A ball may be taken as soon as it is this bowler's turn and the table faces them, also while
  the pinsetter runs; it can only be thrown in the roll phase (a flick before that sets it down).
- Each throw needs a ball taken again. A thrown ball is not on the rack until it has come home.
- The rack stays a queue (section 15). A ball that is out leaves its place empty; on a throw it
  moves to the last place as before.
- Model for the view (replaces `rack.away` and the meaning of `canRoll` for drawing):
  `model.rack = { colors: number[6], out: number[], pick: number }`: `out` lists the ball indices
  not on the rack (in the hand, set down, on the lane, coming home).
  `model.hand = { x, y } | null` (in a hand, the finger's or the computer's), `model.placed =
  { x, y } | null` (set down on the approach); both are ball `model.ballColor`.
  `model.pickHint` true: the bowler on this screen must take a ball; the view points at the rack.
  `model.canRoll` true now only means "a set-down ball may be flicked": the view's touch hint.
  When a ball that was in the hand or set down is on the rack again, the view eases it from where
  it last drew it to its place.
- Every ball at rest (rack, hand, set down) shows its weight as a number on the ball.

### 17.3 The call, for each reader
- The view no longer draws the call in the lane when `model.callOverlay` is true. The runner
  calls `view.drawCallAt(ctx, cx, cy, width, turned, call)` after the lane is drawn, with the
  transform reset to canvas pixels: `cx, cy` the panel's centre and `width` its width in canvas
  pixels, `turned` true to draw it rotated 180 degrees, `call` = `{ kind, t }`. Same panel art and
  animation per look as today, complete at any size from 300 canvas px wide up.
- Where: two iPads: one panel on each device, upright for the person sitting at it. Pass and
  play: one panel in the lower half upright and one in the upper half turned. One player: one
  panel, upright, in the upper half. Panels are in screen space, so they stay put while the table
  turns.

### 17.4 The table turns while the pins are set
- When a counted ball ends the bowler's frame and the other seat is up (and the match is not
  over), the spin starts `TURN_LEAD_MS` (900) after the count, plus the usual half round trip on
  two iPads, and runs during the pinsetter's cycle. The roll phase starts when both are done.
  The pinsetter's sim calls (`sweep`, `rack`) still happen at their plan times. A guest that
  joins or resyncs mid-way adopts both.

### 17.5 The lane theme in the game
- The menu's "Look" row becomes "Scene" (it said "Lane theme" until 2026-12-21) with the three looks as direct choices, on either
  iPad: a guest asks the host (`{t: 'look', look}`), the host applies and tells both as it does
  for any tuning change.

### 17.6 Sounds
- Same `sfx` function names. Each is rebuilt to sound like the real thing (17.6 in the sound
  worker's brief), plus `sfx.take(lb)` (a ball lifted off the rack), `sfx.put()` (set down on
  the approach), `sfx.rackKnock(level)` (a ball rolling back into the others). A dev page
  `dev/bowling-sounds.html` plays every sound for the owner to judge. Recordings are a separate,
  later decision (the owner must approve any file).

### 17.7 Files and owners
- Sim worker: `sim.js`, `tuning.js`, `bot.js`, `tools/recroom-bowling-test.mjs`,
  `tools/recroom-bowling-bot-test.mjs`.
- View worker: `view.js`, `theme.js`, `scorer.js`, `dev/bowling-art.*`,
  `tools/recroom-bowling-view-check.mjs`.
- Sound worker: `sounds.js`, `dev/bowling-sounds.*`, `tools/recroom-bowling-sound-check.mjs`.
- Runner worker (after the three above): `play.js`, `table.js`, `throw.js`, `main.js`,
  `index.html`, `hud.css`, `tools/recroom-bowling-duo-test.mjs`.

### 17.8 As built (runner worker)
- **Roll message** carries `b` (the seat's ball). The host and guest refuse a `b` that is present but not an
  integer 0..5 (the host answers with a `state`); a roll with no `b` uses the seat's own ball.
- **Early turn.** `TURN_LEAD_MS = 900` is exported from `table.js`. `table.spinning` now means "the table is
  turning right now"; the new `table.turnPending` means a turn is planned or under way. Phase stays `'cycle'`
  while the table turns; `'spin'` is used only by `again` (and if the pinsetter ever finished first). The
  `spin` event is raised at the count, with `delayMs` = 900 + the half round trip. `state.spin.elapsed` is
  measured from the host's planned start without its half-round-trip delay (negative until the turn begins),
  so a guest starts at `rx - elapsed`. A guest's `adopt` raises `cancelInput` only when the state makes a hold
  wrong (new match, another bowler up, a ball thrown, over, calibration), so a bowler who has taken a ball
  during the pinsetter's cycle keeps it when the cycle's closing `state` arrives.
- **Event order** per delivery on both devices: `result`, `cycle`, `spin` (only when the other seat is up),
  `cleared`, `set` (rack), `turn` or `over`.
- **Rack.** No thrower change was needed for a hold that starts at the rack (`flick.down` already accepts any
  touch on the near half); `throw.js` gained `onLift(x, y)` (a release or foul-line crossing under the minimum
  speed: a set-down) and keeps `onCancel` for a taken-away hold. The ball in the hand follows the raw finger
  over the rack; a release over the rack (not between the gutters' outer edges) puts it back.
- **Help** lines: first ball "Touch a ball on the rack, carry it to the approach and flick. ..."; a set-down ball
  that has waited 3.5 s in the roll phase "Touch the approach and flick."; a flick during the cycle "The pins are
  still being set.". The old "Player N: your frame." and "Tap a ball on the rack" lines are gone.
- **Lane theme.** A guest's `{ t: 'look', look }` is validated by the host table, which raises a `look` event;
  the runner applies it as a tuning change (saved, applied when the table is idle, sent to both). `table.askLook(i)`
  sends it. `play.setLook(i)`, `play.look` and `play.looks` replace `cycleLook()`; `lookName` stays.
