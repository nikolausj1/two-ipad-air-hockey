# Darts: interface contract

Game four of Rec Room. There is no PRD: on 2026-12-09 the owner was asked ten
questions and answered "use your picks and get started", so every choice in
section 0 is the lead's recommendation, approved. This file fixes the names and
shapes the separately written files share. If something here is wrong, say so
in your report; do not quietly change a shared name.

## 0. What was chosen

1. **Two throws behind a switch.** `'aim'` (the default): hold a finger on the
   mat to aim (a faint ring on the board follows), then flick; a clean flick
   lands on the ring, a crooked or mistimed one drifts off. `'flick'`: no aim
   mark; the flick's direction steers left and right and its speed sets height.
   The switch is per device (each player may throw their own way).
2. **A friendly board.** Trebles, doubles and the bull are about twice as wide
   as on a real board, on sliders.
3. **One table, as in Bowling.** The board is on the far iPad, face on and
   upright for the thrower; the watcher reads it upside down and gets an upright
   score strip. After each visit of three darts the darts are pulled out and the
   table turns while they are. Against the computer and alone it never turns.
4. **Games:** 301, 501, 701, Cricket, Around the Clock, Count-Up (8 rounds).
5. **501 options** chosen at the start: finish straight out (default) or double
   out; one leg (default) or best of three.
6. **Cricket:** standard, with points; a "quick" switch plays it with no points.
7. **Three looks**, switchable in the game from either iPad:
   0 "Pub" (1960s-70s: bristle board with a wire spider in an oak cabinet, chalk
   on slate, brass darts with feather flights), 1 "Arcade" (1980s-90s coin-op
   soft-tip machine: plastic segments with holes, red LED digits, lamps),
   2 "Cosmic" (glowing board and neon wire; named "Blacklight" until 2026-12-17).
8. **Seven retro touches:** the score chalked by hand (Pub) or LED digits
   ticking down (Arcade); a caller for the visit total (silent for now: a
   recorded announcer is to come, section 10); rare bounce-outs off the wire;
   darts pulled while the table turns; finish hints at 170 and under; three
   sets of house darts (light, medium, heavy); cabinet doors opening (Pub), a coin drop (Arcade), the
   lights coming on (Blacklight) at the start of a match.
9. **Four ways to play:** two iPads, pass and play, the computer (three
   levels), alone (best kept on the device).

Standing notes from the owner that apply: materials must "look realistic";
things need depth, not flat top-down shapes; a result must be readable on both
iPads.

## Rules for everyone

- Plain ES modules, no build step, no dependencies, no image files, no web
  fonts. Code style as in `public/recroom/*.js` (2-space indent, single quotes,
  semicolons, JSDoc on exports, comments that say why).
- Only touch the files your package lists. Do not edit any shuffleboard, alley
  or bowling file, any Air Hockey file (`public/*.js`, `public/index.html`,
  `public/style.css`, `public/sw.js`, `server.js`), or the lead's files below.
  Ask for a change in your report.
- Do not commit, stage, or run any git command that changes anything.
- Rules, board, throw, table, bot, cycle and tuning are pure: no DOM, run under
  plain `node`. Tests are `node tools/<name>.mjs`, print `ok` / `FAIL` lines and
  exit 1 on a failure (see `tools/recroom-bowling-rules-test.mjs` for the style).
- Art and sound packages may look at their own dev page with headless Chrome
  (section 13). Nobody uses the owner's browser or port 8080.
- No trademark of any dart or dartboard maker, machine maker, league or
  broadcaster, and no copy of a real machine's screen or a real maker's flight
  print. The looks are of an era, not a brand.
- The existing tests must keep passing untouched: `node tools/recroom-smoke.mjs`,
  `recroom-lane-test.mjs`, `recroom-table-test.mjs`, `recroom-bot-test.mjs`,
  `recroom-alley-test.mjs`, `recroom-alley-duo-test.mjs`,
  `recroom-bowling-test.mjs`, `recroom-bowling-rules-test.mjs`,
  `recroom-bowling-duo-test.mjs`, `recroom-bowling-bot-test.mjs`.

## Files

| File | Owner |
|---|---|
| `public/recroom/games/darts/tuning.js`, `cycle.js`, `board.js`, `tools/recroom-darts-board-test.mjs` | lead (written) |
| `public/recroom/games/darts/rules.js`, `rules-x01.js`, `rules-cricket.js`, `rules-clock.js`, `rules-countup.js`, `checkout.js`, `tools/recroom-darts-rules-test.mjs` | package R |
| `public/recroom/games/darts/throw.js`, `tools/recroom-darts-throw-test.mjs` | package A |
| `public/recroom/games/darts/view.js`, `theme.js`, `public/recroom/dev/darts-art.html` (+ `darts-art.js`), `tools/recroom-darts-view-check.mjs` | package V |
| `public/recroom/games/darts/dartart.js` (the lead wrote a stand-in; replace it), `public/recroom/dev/darts-dart.html` (+ `.js`) | package D |
| `public/recroom/games/darts/scorer.js` (the lead wrote a stand-in; replace it), `public/recroom/dev/darts-scorer.html` (+ `.js`) | package S |
| `public/recroom/games/darts/sounds.js`, `public/recroom/dev/darts-sounds.html` (+ `.js`), `tools/recroom-darts-sound-check.mjs` | package C |
| `public/recroom/lobby.js`, `index.html`, `style.css` | package L |
| `public/recroom/games/darts/table.js`, `tools/recroom-darts-duo-test.mjs` | package T (after R and A) |
| `public/recroom/games/darts/bot.js`, `tools/recroom-darts-bot-test.mjs` | package B (after R) |
| `public/recroom/games/darts/play.js`, `public/recroom/main.js` | lead |

## 1. Frames and units

As in `CONTRACT.md` section 1 and `lane.js`. Positions are **world pixels** in
the **lane frame**: `x ∈ [0, W]`, `y ∈ [0, L]`, `L = 2H + G`. The thrower stands
at `y = L` and throws toward `y = 0`; "forward" is `-y`; the thrower's left is
the smaller `x`. The thrower's screen is `y ∈ [H + G, L]`, the far screen is
`y ∈ [0, H]`. On one iPad `G = 0`, the world is the reference shape (820 x 1180
per screen) and the whole table is drawn at half size.

The board hangs on the far screen, **upright for the thrower**: the 20 is at
the top, which is toward `-y`, and the 1 is to its right, toward `+x`. "Lower on
the board" is a larger `y`. When the table turns for the other thrower the
whole lane frame turns with it, so everything here is always written from the
thrower's end.

Tuning speeds are in reference px/s (`H = 1180`); multiply by `geo.s`.

## 2. `tuning.js`, `cycle.js`, `board.js` (lead, written): read them

```js
// tuning.js
export const REF_W, REF_H, LOOKS, SETS, THROW_MODES;
export const TUNING, TUNING_META;
export function sanitizeTuning(obj) -> full tuning object
export function setSpec(i, tuning) -> { name, grams, sway, speed }
export function dartsGeometry(cfg, tuning) -> geo
```

`geo` fields (world px): `W H G L s base cx`; the board `bx by` (centre), `R`
(outer edge of the number ring), `Rd` (outer edge of the double ring, the
scoring face), `rings: { bull, outer, t0, t1, d0, d1 }` (radii: inner bull, outer
bull, treble inside and outside, double inside and outside; `d1 === Rd`),
`wireW` (half the width of a wire for the bounce test); `scorer: {x, y, w, h}`
(the scoreboard across the far end); `wall: {x0, y0, x1, y1}` (a dart can land
nowhere else); `floorY` (far screen: a bounced dart lies around this `y`, at
the foot of the board); `hudFar: {x, y}` (the watcher's score strip, a DOM box
the runner places: keep the art plain there); thrower's screen: `ocheY` (the
throw line), `pad: {cx, cy, half}` (the aim mat, a square), `aimGain` (board px
per mat px), `holder: {x, y, step}` (the visit's darts stand at
`(x, y + i * step)`, `i = 0..2`), `chips: [{x, y, r}]` (the three house sets),
`hudNear: {x, y}`; and for `flick.js`: `nearFoulY` (= `ocheY`) `holdMinX
holdMaxX holdMaxY homeX homeY`.

`LOOKS = ['Pub', 'Arcade', 'Cosmic']`; `tuning.look` is an index.
`SETS` are the three house sets, index 0 light, 1 medium, 2 heavy.
`THROW_MODES = ['aim', 'flick']`.

```js
// cycle.js: timings shared by the table, the view and the sounds (ms)
export const CALL_MS, SPIN_MS, PULL_LEAD_MS, PULL_MS, TURN_LEAD_MS, INTRO_MS, LABEL_MS;
```

```js
// board.js
export const NUMBERS;                       // clockwise from the top: 20, 1, 18, ...
export function hitAt(geo, x, y) -> hit
export function wireDist(geo, x, y) -> px to the nearest wire (Infinity off the face)
export function resolveLanding(geo, tuning, x, y, seed) -> { x, y, hit, bounce, off }
export function targetPoint(geo, ring, n) -> { x, y }      // the middle of a bed
export function parseTarget(label) -> { ring, n } | null   // 'T20', 'D16', 'S5' or '5', '25', 'BULL'
export function missHit() / bounceHit() -> hit
```

A **hit** is plain data: `{ ring, n, mult, score, label }`.

| `ring` | `n` | `mult` | `score` | `label` |
|---|---|---|---|---|
| `'single'` | 1..20 | 1 | n | `'20'` |
| `'double'` | 1..20 | 2 | 2n | `'D20'` |
| `'treble'` | 1..20 | 3 | 3n | `'T20'` |
| `'outer'` (the 25 ring) | 25 | 1 | 25 | `'25'` |
| `'bull'` (the inner bull) | 25 | 2 | 50 | `'BULL'` |
| `'miss'` (the number ring or the wall) | 0 | 0 | 0 | `'MISS'` |
| `'bounce'` (hit a wire and fell out) | 0 | 0 | 0 | `'OUT'` |

`resolveLanding` is where a thrown dart ends up: the same answer on both iPads
for the same `(x, y, seed)`. A dart on a wire either bounces out
(`bounce: true`, `hit.ring === 'bounce'`, chance `tuning.bounce`) or is pushed
off the wire into the bed it is nearer; `off: true` is a dart outside the board
altogether (it sticks in the wall).

## 3. `rules.js` and the four games (package R)

```js
// rules.js
export const GAMES = ['x01', 'cricket', 'clock', 'countup'];
export const DARTS_PER_VISIT = 3;
export function sanitizeOpts(game, opts) -> full opts for that game
export function createMatch({ game, opts, players, firstSeat }) -> match
```

`opts` by game (anything else is dropped, anything missing gets the default):
`x01`: `{ start: 301 | 501 | 701 (501), out: 'double' | 'straight' ('straight'),
legs: 1 | 3 (1) }`; `cricket`: `{ points: boolean (true) }`; `clock`: `{}`;
`countup`: `{ rounds: 8 }`. An unknown `game` is `'x01'`.

`rules.js` holds the match (seats, the visit, legs, state) and hands each dart
to the game's own module (`rules-x01.js` and so on), one small pure module per
game with the same shape, so a fifth game is one more file. Their shape is
yours to choose; say what it is at the top of `rules.js`.

### The match

Read-only: `game`, `opts`, `players` (1 or 2), `turn` (the seat to throw),
`first` (the seat that began the match), `starter` (the seat that began this
leg), `dart` (1..3, the next dart of the visit), `dartsLeft` (3..1),
`visit` (this visit's hits so far, an array of hit objects, emptied when the
visit ends), `lastVisit` (`{ seat, hits: [hit...], total, bust }` of the visit
that ended last, or null), `count` (darts thrown this match by everyone: both
tables stamp a throw with it), `over`, `winner` (seat or null), `tie`,
`legs: [a, b]` (legs won), `leg` (1-based), `scores: [a, b]` (the headline
number of each seat: x01 what is left; cricket points; clock how many targets
are done, 0..21; count-up the total), `thrown: [a, b]` (darts thrown by each
seat this match).

```js
match.throwDart(hit) -> result | null     // null when the match is over
match.summary(seat) -> plain data for the scorer (below)
match.getState() -> plain JSON            match.setState(state)
match.reset({ firstSeat?, game?, opts? }) // a new match on the same object
```

`result`: `{ seat, dart (1..3), hit, counted, bust, why, visitEnd, visitTotal,
legEnd, legWinner (seat | null), matchEnd, turn (the seat to throw next),
call: null | { kind, text } }`. `why` is null unless the dart busts in x01:
then `'over'` (below 0), `'one'` (1 left on double out) or `'double'` (0 on a
dart that is not a double), so the floor can say why. `counted` is what the dart was worth to the
game: a number for x01 (0 on a bust dart) and count-up; `{ marks, points }` for
cricket (`marks` 0..3 that landed on a number still open for the thrower);
`1` or `0` for the clock (the target was hit or not). `visitTotal` is the
visit's score so far for x01 and count-up (0 after a bust), marks so far for
cricket, targets hit so far for the clock.

A visit ends after three darts, on a bust, and when a leg or the match ends.
With two players the turn then passes to the other seat; with one it stays.

### x01

Each seat starts on `start`; a dart takes its score off. **Double out:** the
dart that reaches exactly 0 must be a double or the inner bull. A dart that
would leave less than 0, exactly 1, or 0 without a double is a **bust**: the
visit ends and the seat goes back to what it had when the visit began.
**Straight out:** any dart that reaches exactly 0 wins; only below 0 busts.
Reaching 0 wins the leg. `legs` is "best of": with 3, two legs win the match.
A new leg puts both seats back on `start` and is begun by the seat that did not
begin the last one. One player: the match is over when the leg is; their
result is `thrown[0]` (fewer is better).

### Cricket

Numbers 20, 19, 18, 17, 16, 15 and the bull (the 25 ring is 1 mark, the inner
bull 2; a single 1, a double 2, a treble 3). Three marks close a number for a
seat. Marks beyond three on a number the other seat has not closed score its
value each (the bull 25), when `opts.points` and there are two players. A seat
wins on the dart after which it has closed all seven and (with points) has at
least as many points as the other. One player: over when all seven are closed;
the result is `thrown[0]`.

### Around the Clock

Hit 1, 2, ... 20 in order, then the bull (either ring). Any ring of the number
counts as one step. The first seat to hit the bull wins at once.

### Count-Up

`rounds` visits each; every dart adds its score; the higher total wins, equal
totals are a tie. One player: the result is the total (higher is better).

### Calls

`result.call` is the one thing worth announcing about this dart, or null. The
highest of these that applies:

| `kind` | `text` | When |
|---|---|---|
| `'win'` | `'GAME SHOT'` (x01), `'WINNER'` (the others) | the dart that wins the match |
| `'tie'` | `'A TIE'` | the dart that ends a match level |
| `'leg'` | `'LEG'` | the dart that wins a leg but not the match |
| `'bust'` | `'BUST'` | x01 |
| `'180'` | `'180'` | x01 and count-up: the third dart of a visit worth 180 |
| `'ton'` | the visit total, e.g. `'140'` | x01 and count-up: a visit of 100 to 179, on its last dart |
| `'closed'` | e.g. `'20 CLOSED'`, `'BULL CLOSED'` | cricket: the dart that closes a number |
| `'bull'` | `'BULLSEYE'` | an inner bull that counted |
| `'bounce'` | `'BOUNCE OUT'` | `hit.ring === 'bounce'` |

### `summary(seat)`

Always: `{ game, seat, score (the headline number), legs, thrown }`, plus:

- x01: `left`, `start`, `rows: [{ scored, left, bust }]` (this leg's finished
  visits, oldest first), `avg` (three-dart average over the match, one decimal),
  `hint` (the finish for what is left with the darts still in hand when the seat
  is on turn, three darts otherwise: labels joined by spaces, e.g.
  `'T20 T18 D8'`, or `''`).
- cricket: `points`, `marks: { 20: 0..3, 19, 18, 17, 16, 15, 25 }`, `closed`
  (how many of the seven).
- clock: `next` (1..20, 25 for the bull, 0 when done), `done` (0..21).
- count-up: `total`, `rounds: [n, ...]` (finished visits), `round` (1-based, the
  one being thrown), `roundsMax`.

### `checkout.js`

```js
export function checkout(left, darts, out) -> string[] | null
```

The labels of a finish for `left` with at most `darts` (1..3) darts, the
shortest there is, or null. `out` `'double'`: the last label is a double or
`'BULL'`; 170 is `['T20', 'T20', 'BULL']`; 169, 168, 166, 165, 163, 162 and 159
have none. Among equal lengths prefer the ones a player would be told: start on
T20 or T19 where that works, end on D20, D16, D18, D12, D8 or D10 before an odd
double. `out` `'straight'`: any last dart. Nothing above 170 (double) or 180
(straight).

### The test (`tools/recroom-darts-rules-test.mjs`)

Every rule above, each game with one and two players: a nine-dart 501, each
kind of bust (below 0, on 1, 0 without a double) and the score going back, a
straight-out finish on a single, best of three with the starter changing,
cricket closing, scoring, the win needing the points, the quick game, a
bounce-out and a miss scoring nothing in every game, the clock's order and its
bull, count-up's eight rounds and a tie, every call, `getState` / `setState`
giving a match that plays on the same from any point (mid-visit too),
`reset`, `summary` for each game, and `checkout` for 170, 167, 164, 161, 160,
100, 50, 40, 32, 3, 2, the seven with no finish, one and two darts in hand, and
straight out.

## 4. `throw.js` (package A)

The finger to a thrown dart. Pure; wraps `createFlick` from `../../flick.js`
the way `games/bowling/throw.js` does (read it).

```js
export function createDartThrow({ geo, tuning, mode, set, gain, random, onHold, onThrow, onLift, onCancel }) -> thrower
thrower.down(x, y, tMs) -> boolean     thrower.move(x, y, tMs)     thrower.up(tMs)     thrower.cancel()
thrower.enabled (get / set)            thrower.held                thrower.x, thrower.y
thrower.setGeo(geo, tuning)            thrower.setMode('aim' | 'flick')      thrower.setSet(0 | 1 | 2)
thrower.aimAt(tMs) -> { x, y } | null  // where the ring is now: only in 'aim' mode while held
```

`gain` multiplies the finger's velocity before anything else (the runner gives
1 on two iPads and less on one). `random` is a `() => number` in 0..1 (default
`Math.random`); the test passes its own. `onHold(x, y)` as in flick.js.
`onLift(x, y)`: the finger let go too slowly to throw. `onCancel()`: the hold
was taken away.

`onThrow(th)`: `th = { x0, y0, x, y, speed, dur, mode, seed }`: where the dart
left the hand, where it lands in the board's plane (lane px, clamped into
`geo.wall`), the finger's speed (world px/s, after `gain`), the flight in ms,
and a whole number `seed` in `0 .. 2^31 - 1` from `random` (the table gives it
to `resolveLanding`).

The flick itself is flick.js unchanged: give it a tuning whose `flickGain` is
`tuning.flickGain * gain`, `maxSpeed` is `tuning.maxSpeed * geo.s`,
`minShotSpeed` is `tuning.minThrowSpeed * geo.s` and `flickWindowMs` as it is.
A finger carried over the oche (`geo.nearFoulY`) releases the dart there (no
foul in darts).

With `sweet = tuning.sweetSpeed * geo.s * setSpec(set, tuning).speed`,
`q = speed / sweet`, `(ux, uy)` the unit direction of the flick (`uy < 0` is
toward the board) and `Rd = geo.Rd`:

**`'aim'`.** The mat is a map of the board: a finger at `geo.pad.cx, cy` aims
at the middle of the board, and a finger `(dx, dy)` from there aims
`(dx, dy) * geo.aimGain` from it. The aim follows a **settled point**, not the
raw finger: it eases toward the finger (time constant `tuning.aimSettleMs`)
only while the finger moves slower than `tuning.aimLockSpeed * geo.s`, and
stands still while it moves faster, so the flick itself does not drag the aim
forward. (Measure the finger's speed over its last 40 ms or so.) The hand also
**sways**: a slow smooth wander of the ring, at most
`tuning.sway * Rd * setSpec(set).sway` in each axis, from two or three sines of
different periods between 1 and 4 seconds with phases drawn from `random` when
the hold begins. `aimAt(t)` is the settled point mapped to the board plus the
sway at `t`. At release the dart lands on `aimAt(release)` plus:

- sideways drift: with `d = tuning.aimStraight`, 0 while `|ux| <= d`, else
  `tuning.aimDrift * Rd * (ux - sign(ux) * d)` in `x`;
- power: 0 while `1 - b <= q <= 1 + b` (`b = tuning.sweetBand`); a soft flick
  drops, `+tuning.aimDrop * Rd * ((1 - b) - q)` in `y`; a hard one sails,
  `-tuning.aimRise * Rd * (q - (1 + b))` in `y`;
- scatter: a normal draw with sigma `tuning.scatter * Rd` in each axis.

**`'flick'`.** No ring (`aimAt` is null). The dart lands at
`x = geo.bx + (x0 - geo.pad.cx) * tuning.flickStand + (ux / -uy) * tuning.flickThrow * Rd`,
`y = geo.by - ((q - 1) / tuning.flickSpan) * Rd`, plus the same scatter.

Both: `dur = tuning.flightMs / q`, kept within 0.6 and 1.5 times
`tuning.flightMs`. The landing point is clamped into `geo.wall`.

`tools/recroom-darts-throw-test.mjs`: with a fixed `random`: a straight flick at
the sweet speed in `'aim'` lands on the ring (within sway and scatter, and
exactly on it with `sway` and `scatter` 0); the ring maps mat to board by
`aimGain`; a flick does not move the settled point but a slow drag does; a
crooked flick drifts to the side it leans, a soft one lands lower, a hard one
higher, and inside the straight zone and the sweet band nothing moves; the
sway stays within its bound and differs between holds; a heavier set sways
less and needs a faster flick; `'flick'`: faster is higher, leaning right is
further right, standing right is further right; a release under the minimum
calls `onLift` and not `onThrow`; a finger over the oche throws; every number
scales with `geo.s` (the same gesture on a half-size world lands at the same
place on the board); `seed` is a whole number in range; `cancel` and
`enabled = false` behave as in bowling's thrower.

## 5. `table.js` (package T, after R and A)

One device's copy of the game, with no DOM: turn flow, the host / guest
messages, the pull and the spin. **Read `games/bowling/table.js` first and keep
its shape**: the same modes, the same `cfg` / `state` / `sync` / `again` /
`look` / `calib` messages, epochs and eras, the held `state`, the guest's
`sync` when it has heard nothing, `requestCfg`, `setView`, `setCalib`, the
spin with the host's half round trip. What differs is below.

```js
export function createDartsTable({ mode, cfg, tuning, view, players, game, opts, botSeat, turns,
                                   send, rtt, peerPresent, random, now, on }) -> table
```

Members: `mode match lane players turns botSeat`; getters `cfg tuning geo epoch
era phase facing spinning turnPending calibOn lastTick still last peerAway`;
`darts` (this visit's darts in the board, on the wall or on the floor, oldest
first: `{ x, y, seat, set, seed, bounce, off, hit, i }` with `i` 0..2);
`flight` (null or `{ x0, y0, x, y, t0, dur, seat, set, seed }`: `t0` on this
device's clock); `pull` (null or `{ t0, dur }` while the darts are pulled);
`sets: [a, b]` (each seat's house set, 0..2, default 1); `remoteAim` (null or
`{ x, y }`: the other device's aim ring, null when it has said nothing for
400 ms); `localSeat() canThrow(seat) throwDart(th, seat) aim(x, y) setDarts(set,
seat) tick(now) again(opts) onMessage(msg) sync() stateMsg() askLook(look)
applyState(msg) resync() onPeer(ev) requestCfg(cfg, tuning) setView(w, h)
setCalib(on)`.

`phase`: `'throw'` (the seat on turn may throw), `'fly'` (a dart is in the
air), `'pull'` (the visit is over: the darts are read, then pulled), `'spin'`
(only the table is still turning), `'over'`.

**A throw.** `throwDart(th, seat)` takes the thrower's `th` (section 4) when
`canThrow(seat)`: the flight starts on this device at once (`flight`, phase
`'fly'`, event `throw`) and the other device is sent `{ t: 'throw', e: epoch,
c: era, n: match.count, x0, y0, x, y, dur, seed, set }`. Each device lands its
own copy when `now >= flight.t0 + flight.dur`: `resolveLanding(geo, tuning, x,
y, seed)` gives the dart (pushed onto `darts`, event `land`). The authority
then gives `hit` to `match.throwDart`, raises `result` (the rules' result plus
`n`, the dart's number in the match) and sends its `state`; a guest shows its
own landed dart and waits for that `state`, as bowling's guest waits after its
pins rest (hold a `state` that arrives before the local dart has landed, at
most `STATE_HOLD_MS`). A throw the host cannot accept (wrong epoch, era, count,
turn or phase) is answered with the whole `state`.

**After the result.** Not the end of the visit: phase `'throw'` again. The
visit ended and the match goes on: phase `'pull'`; the pull runs from
`PULL_LEAD_MS` after the result for `PULL_MS` (`pull`, event `pull` with
`{ durMs, delayMs }`), then `darts` is emptied (event `pulled`). When the table
turns (`turns` and the next seat is the other one) the spin starts
`TURN_LEAD_MS` after the result plus the host's half round trip, so the table
turns while the darts come out; the `'throw'` phase and the `turn` event come
when both are done. The match ended: phase `'over'` at once, the darts stay in
the board, event `over`.

**`state`** carries `epoch era phase facing match (getState) darts last sets
calib`, `pull: { elapsed, dur } | null`, `spin` as in bowling, and `flight:
null` (a state is never sent mid-flight by the authority except to refuse a
throw or answer a `sync`; then it carries `flight: { ...the throw, elapsed }` so
a joining guest can show the rest of it). A state that refuses a throw is marked
`refused: 1`. While the guest's own dart is in the air it drops a state of the
same match and count that is not marked (it was sent before the host heard of
the dart; taking it would pull the dart out of the air), holds one whose count
is ahead until the dart lands, and takes a refusal at once. A guest that has
heard nothing for 5 s asks with `sync`, in any phase (a rematch or a new board
may have been lost while it sat on a finished match), and a stale `again` from
it is answered with the present state.

**Other messages.** `{ t: 'aim', x, y }` (or `x: null` when the hold ends):
`table.aim(x, y)` sends it, at most one every 40 ms and always the null; the
receiver keeps `remoteAim`. `{ t: 'set', e, seat, set }`: a seat's house darts,
with the rules bowling's `ball` message has (a guest's own choice survives an
adoption). `look`, `again` (`again(opts)` may carry `{ game, opts }` for the
next match; the authority sanitises them), `sync`, `cfg` (with `game: 'darts'`),
`calib`: as in bowling.

**Events** (`on(type, data)`): `cfg`, `cancelInput`, `look`, `notice`, `adopt`,
`restart`, `throw` `{ seat, local, flight }`, `land` `{ seat, dart }` (`dart` is
the entry pushed onto `darts`), `result`, `pull`, `pulled`, `spin`, `turn`,
`over`, `set` `{ seat, set }`, `calib`.

A new match (`again`): the seat that threw second begins; `darts` emptied;
phase `'spin'` first if the table must turn to face it.

`tools/recroom-darts-duo-test.mjs`: two tables wired to each other with a
delayed, lossy fake link and a fake clock, as `recroom-bowling-duo-test.mjs`
does: a whole 301 between host and guest with both ending in the same state; a
visit's pull and spin timing on both; a throw out of turn refused and put
right; a lost `state` recovered by `sync`; a guest joining mid-flight and
mid-pull; `again` from either side with a new game and options; sets and the
aim message; a tuning change (era) between visits; one iPad with the computer's
seat (no turn) and pass and play (turns).

## 6. `bot.js` (package B, after R)

```js
export function chooseThrow({ geo, tuning, match, seat, level, random }) -> { x0, y0, x, y, speed, dur, seed, target }
```

`match` is the live match (read `game`, `opts`, `dartsLeft`, `summary(seat)`
and the other seat's). The computer picks a bed like a sensible player (x01:
T20 until a finish is on, then `checkout`, and with double out it leaves an
even number when it cannot finish; cricket: the highest number it has open, the
ones worth points first when behind, the bull last; clock: the next number;
count-up: T20), aims at `targetPoint` and misses by a normal scatter whose
sigma is a share of `geo.Rd` by level (`'easy' | 'medium' | 'hard'`). `x0, y0`
is a release point on the mat (near `geo.homeX, geo.homeY`), `dur`
`tuning.flightMs`, `target` the label it went for (for the test). Tune the
three sigmas so that over a few hundred simulated 501 double-out legs
(`resolveLanding` with `tuning.bounce` as it is) the average darts to finish is
about 60 (easy), 33 (medium) and 21 (hard), and say what you got.

`tools/recroom-darts-bot-test.mjs`: those averages inside a sane band, hard
beats medium beats easy over many legs, it finishes every game, never returns a
NaN or a point outside `geo.wall`, and aims at a finish when one is on.

## 7. `view.js`, `theme.js` (package V)

```js
export function createView({ geo, tuning }) -> view
view.setGeo(geo, tuning)            // also when only tuning.look changed
view.drawBackdrop(ctx, pxW, pxH)    // device pixels, identity transform: the room beyond the table
view.draw(ctx, model)               // lane transform already applied by the caller
view.drawCallAt(ctx, cx, cy, width, turned, call)  // canvas px, identity transform; `turned` draws it half round
view.drawSeamTarget(ctx, cfg)       // room transform applied; copy bowling's
view.dispose()
```

`theme.js` exports `LOOK[0..2]` (palettes, fonts from what an iPad has). The
darts' own colours are not in it: they belong to `dartart.js` (section 8), and
the view draws every dart, the chips' included, through `art.draw`.

The model (one object reused every frame):

| Field | Meaning |
|---|---|
| `nowMs` | the frame's time |
| `darts` | `table.darts` (section 5): stuck in the board or the wall, or (`bounce`) lying at the foot of the board |
| `flight` | null or `{ x0, y0, x, y, t, dur, set, seed }`: a dart in the air, `t` ms since it left the hand; with `seed` (the stuck dart's) it ends its flight in the pose it keeps in the board |
| `hand` | null or `{ x, y, set }`: a dart under a finger on the mat |
| `aim` | null or `{ x, y }`: the aim ring on the board |
| `mat` | `'aim'`, `'flick'` or `''`: which marking the mat shows (`''`: nobody throws from here now, draw it plain) |
| `holder` | `{ left, set }`: darts standing in the holder (0..3, not counting one in the hand or in the air) |
| `chips` | `{ pick, on }`: the three house sets beside the mat; `pick` is the thrower's (ringed); `on` false draws them dimmed (they cannot be changed now) |
| `pull` | null or `{ t, dur }`: the darts coming out, `t` ms into it |
| `intro` | null or `{ t, dur }`: the start of a match (below) |
| `canThrow` | the mat invites a touch (a soft pulse) |
| `label` | null or `{ x, y, text, t }`: what the dart that just landed scored (`'T20'`), by the dart, for `LABEL_MS` |
| `scorer` | the scorer model of section 9, passed to `scorer.draw(ctx, geo.scorer, model.scorer)` |

What it draws, far end to near. **Far screen:** the scoreboard's frame in the
look's style, filled by `scorer.draw`; the wall; the board in what it hangs in
(look 0 an open oak cabinet with its doors folded back, look 1 the face of a
coin-op machine, look 2 a black wall with a glowing ring); the board itself
from `geo.rings` and `NUMBERS` exactly (the beds a dart scores in must be the
beds drawn): beds, the wire spider with highlights (look 1: moulded plastic
dividers and a field of small holes), the number ring with its numerals; the
darts in it, each with a soft shadow on the board; the aim ring (faint: a thin
ring and a centre dot, never hiding the bed under it); a bounced dart lying
near `floorY`. **Thrower's screen:** the floor (look 0 worn boards and a rubber
mat, look 1 patterned arcade carpet, look 2 black with glowing tape); the oche
at `ocheY` (a raised brass strip, a painted line, a strip of light); the mat
at `geo.pad`: in `'aim'` a faint ghost of the board's rings and its 20 marker
at `1 / aimGain` scale (it is a map: a finger on the ghost's treble 20 aims at
the real one), in `'flick'` a centre line and an arrow; the holder with the
darts left standing in it; the three house-set chips (a dart of each set and
its weight in grams); the dart in the hand; and last, over everything, the dart
in the air.

**Depth.** The board has thickness and casts a shadow into its cabinet; the
lamp above it lights the top of the board more than the bottom; a stuck dart
points back out of the board toward the thrower and a little down, so it is
seen mostly end on with its flights nearest; darts never look like flat
stickers. **The flight.** From `(x0, y0)` to `(x, y)` over `dur`: it starts
large in the hand, rises (drawn bigger, shadow further from it) and shrinks to
board size as it goes away, turning from lying flat to end on. Everything about
a dart's own shape is `dartart.js` (section 8): the view chooses poses.
**The pull.** Over `pull.dur` the darts wobble, come straight out toward the
viewer (larger, shadow away) and leave the screen toward the thrower one after
another; a dart on the floor is picked up the same way. **The intro**
(`INTRO_MS`): look 0 the cabinet doors swing open on the board; look 1 the
machine wakes (dark, a coin lamp, the segments light in a chase, the board
lights up); look 2 the black lights flicker on. When `intro` is null the room
is as it is in play. **Readability.** Every look keeps the beds, the wires and
a stuck dart's position readable at half size (one iPad).

Keep these plain (the runner puts DOM boxes there): a 130 x 150 px box centred
on `geo.hudFar` and a 300 x 70 px box centred on `geo.hudNear`.

Static parts are cached per geometry, look and pixel scale (see how
`bowling/view.js` and `alley/view.js` cache to offscreen canvases, and their
limit: no canvas side over 4096 device px on an iPad). 60 fps on an iPad.

`dev/darts-art.html`: the three looks side by side, both screens of each, on
fake states (an empty board and a dart in the hand with the aim ring; three
darts in the board; a flight scrubbed by a slider; a bounce-out on the floor;
the pull and the intro scrubbed). `?look=N&scene=name&t=ms&half=1` shows one,
for screenshots.

`tools/recroom-darts-view-check.mjs`: every draw call against a recording fake
context under node; fails on a throw or a NaN argument (see
`tools/recroom-bowling-view-check.mjs`).

Until packages D and S deliver, `dartart.js` and `scorer.js` are the lead's
stand-ins (same exports, a plain dart and a plain slate): import both as they
are and write against sections 8 and 9, not against what the stand-ins draw.

## 8. `dartart.js` (package D)

```js
export function createDartArt() -> art
art.draw(ctx, pose, style)          // one dart
art.shadow(ctx, pose, style, lift)  // its soft shadow on the surface under it
art.dispose()
```

`pose`: `{ x, y, len, yaw, pitch, roll, alpha }`. `(x, y)` is where the **tip**
is, in the caller's current coordinates. `len` is the dart's whole length as
drawn when seen side on. The dart's tail points away from the tip in the
direction `yaw` in the drawing plane (radians; 0 is `+x`, `π / 2` is `+y`).
`pitch` lifts the tail out of the plane toward the viewer: 0 is a dart lying
in the plane (seen side on, full length), `π / 2` points straight at the
viewer (seen end on: the flights' cross over a dot of barrel). So the drawn
length is `len * cos(pitch)` and the parts nearer the viewer are drawn larger
(perspective, about 1 + 0.35 * sin(pitch) at the flights). `roll` turns the
dart about its own axis (the four flights come round). `alpha` 0..1.
`style`: `{ look, set }`. `lift` (px) is how far the dart floats above the
surface: the shadow moves away and softens with it.

A dart is a point, a barrel (knurled rings; brass in look 0 with a heavier,
darker tungsten-coloured set; moulded plastic and a soft tip in look 1; glowing
in look 2), a shaft and four flights (look 0: feather, cut flights for the
other sets), shaded as round things lit from above. It must read at `len` 30
(a dart in the board on one iPad) and hold up at `len` 400 (in the hand on two
iPads). The nine darts' colours are yours: keep them in this file as
`export const DART_STYLES` (`DART_STYLES[look][set]`), so the file works alone.
The three sets of a look must be told apart at a glance at `len` 30 (the flight
colour does that) and get heavier-looking from set 0 to set 2.

`dev/darts-dart.html`: the nine darts (three looks, three sets) at several
pitches, yaws and sizes on a board-coloured and a floor-coloured ground;
`?look=N&set=N&pitch=R&yaw=R&len=N` shows one large, for screenshots.

## 9. `scorer.js` (package S)

```js
export function createScorer() -> scorer
scorer.draw(ctx, rect, model)       // the scoreboard inside rect (lane coordinates, upright for the thrower)
scorer.drawCall(ctx, rect, call)    // the big call centred in rect: { kind, text, t, look, nowMs }
scorer.dispose()
```

`model`: `{ look, nowMs, game, opts, players, names: [string, string?], turn,
dart (1..3), visit: [label, ...] (this visit's darts so far), sums: [summary0,
summary1?] (section 3), legs: [a, b], over, winner, lastVisit, changedAt }`.
`changedAt` is the `nowMs` at which the numbers last changed: animate from it
(chalk being written, digits ticking down from the old value) and be still
after about 900 ms.

`rect` at full size is about 820 x 295 px, and half that on one iPad: it must
read at half size (check it). Each game gets its own board:

- **x01:** each seat's remainder large, its name, legs won (when best of
  three), the last few visits as "scored, left" rows with a bust struck
  through, the three-dart average small, this visit's darts as they land, and
  the finish hint for the seat on turn (`summary.hint`, e.g. `T20 T18 D8`).
- **Cricket:** the seven numbers down the middle, each seat's marks beside
  them (one mark a slash, two a cross, three a circled cross), points on top.
- **Around the Clock:** each seat's next number large and the 21 targets as a
  row ticked off.
- **Count-Up:** round n of 8, each seat's total large, the rounds' scores small.
- One player: one column, centred, with the room used for the rows.

Looks: 0 chalk on slate in a wooden frame (hand-written numerals, uneven, old
chalk smeared underneath; new numbers are written stroke by stroke); 1 a
coin-op machine's display: black glass, red seven-segment LED digits, small
lamps for marks and for whose turn it is (segment digits tick down); 2 neon
tubes and glowing dots on black. Text is drawn upright in the lane frame (it
reads for the thrower).

`drawCall` (about `CALL_MS` long, `t` ms since it began; after that nothing):
a panel 2 wide by 1 high carrying `call.text`, animated in the look's way:
look 0 a chalked flourish on a hanging slate (`'180'` gets the full treatment:
underlined twice, stars), look 1 blocky lamp animations of the era with the
text in segment or dot-matrix letters, look 2 a neon sign flickering on.
`kind` chooses the mood (`'win'`, `'180'`, `'ton'`, `'leg'`, `'closed'`,
`'bull'` are good news; `'bust'`, `'bounce'` are not; `'tie'` neither).
Complete at any size from 300 px wide. Original drawings only.

`dev/darts-scorer.html`: the three looks at full and half size on sample
matches of each game (two players and one), and buttons that play each call.
`?look=N&game=x01|cricket|clock|countup&call=kind&t=ms&half=1&players=1` shows
one, for screenshots.

## 10. `sounds.js` (package C)

```js
export function createDartsSounds(audio) -> sounds
```

`audio` is the shell's `createAudio()`: play into `audio.output` (`{ ctx, out }`,
or null until sound is unlocked: then every call is a silent no-op). Read
`bowling/sounds.js` for the house rules (baked modal synthesis, voice caps, a
shared room, never throws) and follow them.

| Call | Heard |
|---|---|
| `take()` | a dart lifted from the holder: a small metal tick |
| `whoosh(level)` | the dart leaving the hand: a short soft whip of air |
| `thud(level, look)` | the dart into the board. Looks 0 and 2: a steel point into sisal, a tight dry thump with the faintest ring of the barrel. Look 1: a hard plastic tip into a hard plastic board, a dry "tk": a sharp click, a short hollow body (about 70 ms) and often a tiny second tick; louder and brighter for a harder throw (see section 15) |
| `wall(level)` | a dart into the surround: a duller knock |
| `wire()` | a dart striking a wire and bouncing out: a bright tink |
| `floor()` | a dart clattering on the floor, a beat after `wire()` |
| `blip(score, look)` | no sound in any look (the Arcade digits count in silence since 2026-12-17); kept so callers need no change |
| `chalk(ms)` | look 0: chalk on slate for `ms` |
| `tick(ms)` | no sound in any look (as `blip`) |
| `pull(n)` | `n` darts pulled out one after another over `PULL_MS` |
| `doors()` | look 0: the cabinet doors opening |
| `coin()` | look 1: a coin dropping and the machine starting up |
| `power()` | look 2: the black lights humming on |
| `call(kind, look)` | the kinds of section 3. Look 0: a pub (a counter bell, a short murmur or cheer built from noise, a groan for a bust); look 1: square-wave fanfares of the era; look 2: synth sweeps |
| `say(text)` | nothing yet, and no device speech: this is where the recorded announcer (audio files) will go (the owner, 2026-12-22). `play.js` still chooses the phrases and calls it at the same moments |
| `win()` / `lose()` | the end of a match |
| `quiet()` | stop everything at once |
| `warm()` | bake every sound group and the reverb ahead of the first throw, one per timer tick. Idempotent, a no-op until sound is unlocked (call it again), cheap once done |

With sound off no member builds a node.

`dev/darts-sounds.html`: a button for each, per look, for the owner to judge by
ear (see `dev/bowling-sounds.html`). `tools/recroom-darts-sound-check.mjs`:
every call against a fake `AudioContext` under node, no throw, no NaN in a
scheduled value (see `tools/recroom-bowling-sound-check.mjs`); `say` never
throws and never touches `speechSynthesis`.

## 11. `lobby.js`, `index.html`, `style.css` (package L)

- `GAMES` gains `'darts'`; its card is enabled, loses "Coming soon", and reads
  "Darts" / "501, Cricket and more". Darts is offered for every way.
- Setup for darts, instead of "First to" and "Frames":
  - "Game" (`#setup-dgame`, buttons with `data-dgame`): `301`, `501`, `701`,
    `cricket` "Cricket", `clock` "Round the Clock", `countup` "Count-Up". Six
    buttons: let the row wrap to two lines of three.
  - x01 only: "Finish" (`#setup-dout`, `data-dout`): `straight` "Straight out",
    `double` "Double out"; "Length" (`#setup-dlegs`, `data-dlegs`): `1`
    "One leg", `3` "Best of 3".
  - cricket only: "Scoring" (`#setup-dcricket`, `data-dcricket`): `points`
    "With points", `quick` "Quick: no points".
  - On your own: the "Play" row as for bowling (`#setup-solo`), worded for
    darts ("On my own" / "The computer"), stored as `dartSolo`; the level row
    only for the computer.
  - Two iPads: Host / Join as now; the note reads "The host's choice of game is
    the one used."
- Settings gain `dartGame` (`'301' | '501' | '701' | 'cricket' | 'clock' |
  'countup'`, default `'501'`), `dartFinish` (`'straight' | 'double'`, default
  `'straight'`; it was `dartOut` while double out was the default, renamed so
  an old saved `'double'` does not carry over), `dartLegs` (1 | 3, default 1), `dartCricket` (`'points' |
  'quick'`, default `'points'`), `dartSolo` (`'score' | 'bot'`, default
  `'score'`), sanitised and saved like the rest.
- The session for darts is bowling's shape plus `darts`:
  `{ mode, transport, code, gapMm, target, game: 'darts', bot: level | null,
  pass: boolean, frames, darts: { game: 'x01' | 'cricket' | 'clock' | 'countup',
  opts } }` with `opts` as in section 3 (`{ start, out, legs }`, `{ points }`,
  `{}`, `{ rounds: 8 }`). `bot` only on your own against the computer; `pass`
  only for one iPad, two players. A guest's session is as now (the host's `cfg`
  names the game). The other games' sessions gain nothing and lose nothing.
- `index.html`: the darts card; the setup controls above; in the pause menu,
  after `#m-look`, a row `<div id="m-throw" class="menu-look hidden" role="group"
  aria-labelledby="m-throw-label">` in the same markup as `#m-look`, labelled
  "Throw", with two buttons `data-throw="aim"` "Aim, then flick" and
  `data-throw="flick"` "Pure flick". Leave `#m-look` and its three buttons as
  they are (the lead sets their words per game from `main.js`).
  A device that has never chosen starts on Pure flick (the owner, 2026-12-22;
  it was Aim, then flick). A saved choice is kept.

## 12. `play.js` and `main.js` (lead)

`games/darts/play.js` exports `createPlay(o)` with the members
`bowling/play.js` has, plus `throwMode` / `setThrowMode(mode)` and
`lookLabel`. `o` is bowling's plus `darts: { game, opts }`. `main.js` starts it
for `session.game === 'darts'`, words the look row from the runner's `looks`
and `lookLabel`, and wires `#m-throw`. The runner also has `prime()`, which
the shell calls from every touch iOS counts as one (it passes it to the
sounds' `warm()`), and it calls the view's `warm(ctx)` in the
first frame and after a new board, look or size, so nothing is baked mid-throw.
The view draws only what the context can show (no scoreboard, mat markings or
doors for the half of the table on the other iPad) and frees the doors when the
intro ends.

## 13. Looking at your own drawing

```bash
cd public && python3 -m http.server <your port> >/dev/null 2>&1 &
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
  --window-size=820,1180 --virtual-time-budget=3000 \
  --screenshot=<scratch>/shot.png "http://localhost:<your port>/recroom/dev/<page>.html?..."
```

Ports: V 8291, D 8292, S 8293, C 8294, L 8295. Then read the PNG and judge it
as the owner would: does it look like the real thing, does it have depth, can
it be read at half size. Stop your server (`pkill -f "http.server <your port>"`)
before you report. Write screenshots under the scratch directory your brief
names, never in the repo.

## 14. As built: bounce-outs, Cosmic and the first-person view (2026-12-17)

### Bounce-outs are a setting, off by default

- `tuning.bounceOuts` (0 or 1, default 0, slider-style label "Bounce-outs (0 off, 1 on)") sits beside `tuning.bounce`
  (the chance, default 0.15, now "when on"). `bounceChance(tuning)` in `tuning.js` is `bounceOuts ? bounce : 0` and
  is the one place the chance is read: `resolveLanding` (board.js) calls it, so a dart can only bounce out when the
  switch is on. A tuning saved before this has no `bounceOuts` and comes out 0. With it off, nothing in the game
  says "BOUNCE OUT": no dart gets the `bounce` hit, so the rules never make that call.
- Runner: `play.bounceOuts` (boolean: what the host has chosen; the table takes it between darts, like the room
  theme) and `play.setBounceOuts(on)` returning `Bounce-outs: on` or `Bounce-outs: off` (a guest that cannot ask
  returns `''`). It is a tuning change, so it is saved with the tuning, applied through `table.requestCfg`, and
  carried to the guest in the `cfg` message's tuning. A guest asks with `{ t: 'bounce', on: 0 | 1 }`
  (`table.askBounceOuts`); the host table raises `bounceOuts { on }` and the runner applies it. `resetTuning`
  keeps the switch.

### The third scene is Cosmic

`LOOKS[2]` and the theme's name are `Cosmic`. The index, the saved value and the look are unchanged.

### Views (CONTRACT-scenes section 7)

- `STYLES = ['Classic', 'First person']`, `STYLE_LABEL = 'View'` (`tuning.js`); default 0.
- Runner: `o.style` (wins over the saved one; a guest gets the host's `cfg.style`), `play.styles`, `play.styleLabel`,
  `play.style`, `play.setStyle(i)` returning `View: First person` / `View: Classic`, or `''` when `i` is no style.
  The view is applied at once (it is only the picture) and kept on the iPad that decides (`recRoom.darts.style.v1`).
- Two iPads: one view for both, the host decides. The table holds `style`; the `cfg` message carries `style`; the host's
  `table.setStyle(i)` sends a `cfg` with the same world, tuning and era plus the new style; a guest takes the style
  from any `cfg` at once (event `style`), never held for an idle table and never a new era. A guest's `setStyle` sends
  `{ t: 'style', style }` (`table.askStyle`); the host table raises `style { style }` and the runner applies it.
- The view: `view.setFirstPerson(bool)` (the runner calls it every frame from `table.style`), `view.vanishing()`.
  The picture is `view-fp.js`. Classic is untouched: `tools/recroom-darts-style-test.mjs` holds a hash of every drawing
  call of the classic view (baked layers included) taken from the code before this change.

### The first-person picture (view-fp.js)

- One vanishing point: the board's centre on the wall (`geo.bx, geo.by`), at eye height. The far iPad is drawn as in
  Classic. Only the thrower's iPad (the lower part of one iPad) changes, and only the picture: the board, the touch
  mapping (`throw.js`), the landing and the scoring are untouched.
- The wall: seen straight on, under the cabinet and up to the seam. Pub: plaster in the cabinet's shade, the cabinet's own
  oak boards as a dado with a rail, an oak skirting, the lamp's light spilling past the cabinet. Arcade: the machine stands
  on the carpet, so the wall is only its foot (dark face, chrome kick plate, the side stripes carried down, its glow on the
  carpet). Cosmic: black wall, the same thin tubes as the far wall's edges, a violet tube along the foot. The foot of the
  wall is `FOOT[look]` of H below the seam (0.2, 0.06, 0.14).
- The floor: one flat texture (boards / carpet / glowing tape with confetti), laid in perspective a row at a time:
  row `y` is at depth `d = (L - vy) / (y - vy)` (1 at the bottom edge), so every line of the floor runs to the vanishing
  point (Cosmic's tape lines show it best). The texture is baked once per size and scene, with the wall and the rest, into
  the thrower's layer (bands as before); the floor's source is cached and freed with it.
- The throw line is drawn into the floor texture (brass strip, white paint or a strip of light), 0.075 H above the bottom
  edge, so its ends lie on the floor's own lines.
- The aim mat is a touch surface and stays a flat square (a glass plate with the look's piping, the same ghost of the
  board on it): the finger maps to the board exactly as in Classic. The dart stand and the three chips are drawn as before.
- The held dart is seen from behind and a little above (pitch 1.1, 1.18 times the classic length): tail toward the
  eye, tip toward the vanishing point. It follows the finger exactly (the tip stands up the picture on the line from the
  finger to the vanishing point).
- The flight is real perspective: the dart goes in a straight line in space from the held dart (at 0.6 of the wall's distance) to
  the landing point on the wall, plus a slight arc (80 px at the wall's scale), and the picture is the eye's, so it
  shrinks and climbs toward the vanishing point, slowing as it nears the wall. It lands at the same moment as the classic
  flight, the size and pose of a dart in the board (the same `seed` lean and roll).
- Darts in the board, the label, the ring, the pull and the intro are drawn as in Classic. A bounced dart still lies on the
  cabinet's shelf at `floorY` (bounce-outs are off by default; the shelf is above the wall's foot in this picture).

### Dev page

`dev/darts-art.html` takes `style=0|1` (also a View select). `scene=empty` is a held dart with the ring, `scene=full` a held
dart with three in the board, `scene=flight&t=0..520` a dart in the air (use `half=1` to see the whole flight on one iPad;
on two iPads the flight is mostly on the far iPad). `look=0|1|2`, `screen=near|far|both`, `dpr`, `w` as before.

### Tests

`tools/recroom-darts-style-test.mjs`: bounce-outs off by default and the switch (tuning, board, runner, two iPads), the
names, the style on the table and the runner (default, range, saved, `cfg` carrying it, a guest asking the host, a bad
value ignored), the same throws landing in the same bed in both views, classic unchanged call for call, first person
without NaN in every look and geometry, one vanishing point (floor rows, held dart's axis, flight path and size).
`recroom-darts-view-check.mjs` also draws first person in every look, geometry and scale.

### Round two: the held dart, in real 3D (2026-12-17)

The near iPad is now the thrower's own view from the throw line. With WebGL2 the darts are real 3D; without
it the runner shows Classic and says so (below). Everything in the list above about the wall, floor, throw line and
vanishing point still holds; what changed:

- No aim mat is drawn. The finger still maps to the board exactly as the mat did (`throw.js` untouched: finger at the
  pad's centre is the bull, `aimGain`), so the dart lands where the ring is, as in Classic.
- `fpscene.js` (pure, tested in node): the camera and every pose. The wall is the plane z = 0 in lane units; the eye is at
  (`geo.cx`, `geo.by`, `D = FP.EYE * Rd`); the picture is a shift lens on the wall, so a point on the wall is drawn exactly
  where the lane puts it and the 3D picture sits on the 2D one. `clipMatrix(cam, ctx.getTransform(), cw, ch)` folds in
  the canvas transform (turned table, guest offset, one iPad's half scale). Poses: `heldPose` (grip drawn
  `FP.GRIP_UP * Rd` above the finger at depth `FP.HELD_Z * D`, the dart pointing at the aim), `stuckPose` (point in the
  board, tail toward the eye and a little up, from the same `seed` lean), `flightPose` (from the held pose to the
  stuck pose on a small arc; it only gets smaller), `pullPose` (out of the board, carried down across the seam to the
  thrower's side, then gone), `shelfPose` (a bounce-out lying on the shelf).
- `view-fp3d.js`: one shared offscreen WebGL2 canvas (`gl/kit.js`, no stencil) for every view. Each dart is lathed from
  `dartart.js`'s own profiles and colours (barrel kind and knurl, shaft, point, the set's flight shape painted onto
  four vanes), so the 22 g brass Pub dart is the same dart as the classic drawing. Shadows fall on the board
  (three soft passes). The picture is drawn into a scissored box and copied into the 2D canvas at two points of the
  draw order: darts in the board after the far layer (before label and ring), the held dart, the flight and pulled darts
  after the near layer, chips and stand.
- The next dart rests at the pad's centre when you may throw; a finger moves it and the dart turns to
  point at the ring; a flick lets the dart go; the next one comes back up after the visit's pull. When this iPad may not
  throw (`canThrow` false and no finger down) the dart stays down out of the picture.
- The far iPad: the board as Classic plus the 3D darts standing out of it with their shadows. The dart stand (darts
  left), the three weight chips, the label, the calls and the ring are the classic 2D pieces in their usual places.
- `dartart.js` exports `FLIGHT_SHAPES`, `FLIGHT_EXTRA`, `dartProfile`, `TIP_LEN`, `FLIGHT_FROM`, `SHAFT_END` (append only).
- No WebGL2: `play.js` checks `canWebGL2()` (a throwaway context). The style stays 1 on the table, but the picture is
  Classic, `play.style` reads 0, `play.setStyle(1)` returns the notice and changes nothing, and the notice is shown once:
  `First person needs WebGL2, which this iPad does not have: the overhead view is shown.` Under node (tests) `has3d()` is
  false and the 2D first-person drawing above is used.
- Help line in first person (the words "in your hand" were dropped on 2026-12-17, section 16): `Rest a finger on the dart and move it to aim: the ring on the board follows.
  Then flick toward the board.`
- Dev page: `scene=rest` (the held dart at rest), `scene=pull&t=0..2400`, `hx=`, `hy=` (the finger, lane px) in
  `scene=empty` and `scene=full`.
- Test: `tools/recroom-darts-fp3d-test.mjs` (the clip matrix matches the 2D picture in every transform, wall points
  exactly on the lane, the held dart points at the aim, flight starts at the held dart and ends in the stuck pose and only shrinks,
  pull comes to the thrower, bounce on the shelf).

## 15. As built: the Arcade landing and silent counting (2026-12-17)

The owner, after playing on iPads: the counting-up sound and the dart landing in the Arcade were
not liked; the landing should be "like hard plastic going into hard plastic".

- `thud(level, look 1)` plays two baked layers: `clack` (4 variants) and `clackEdge` (4 variants,
  a brighter click that grows with `level^1.6`). The old soft `tock` is gone. Looks 0 and 2 are
  untouched (`thudBody` and `thudBright` are byte for byte the same; the sound check holds their
  checksums).
- `clack` limits (held by `tools/recroom-darts-sound-check.mjs`): 45 to 95 ms long; under 200 Hz
  less than 5%; 200 Hz to 1.5 kHz 50 to 90%; 1.5 to 6 kHz 10 to 40%; over 6 kHz under 12%;
  centroid 1.0 to 2.2 kHz; 30 dB down within 60 ms; no DC; three of the four variants carry a
  second tick 15 to 30 ms after the first.
- `blip` and `tick` are no-ops in every look; `play.js` still calls them. The kits `tick` and
  `assembleTicks` are removed.
- The Arcade bounce-out still uses `wire()` (metal on wire) and `floor()`: `play.js` calls them
  with no look, so a plastic version needs a one-line change there. Left as is.
- The new kits use their own noise stream, so the noise grain of the other baked sounds (wall,
  wire, floor and so on) differs slightly from before; the sounds are the same.

## 16. As built: no hand in first-person darts (2026-12-19)

The owner, 2026-12-19, on the sculpted hand: "The hand looks bad. Let's remove the hand."

There is no hand. First-person darts shows the dart alone: the held dart under the finger, the dart in the air and the
darts in the board. There is no switch and no saved choice. Nothing about where a dart lands, scoring, the flick, the
help lines or what the two iPads send changed.

History, in two lines: on 2026-12-17 a sculpted hand with a sleeve and a show/hide switch were built, over the capsule
hand of section 14, and on 2026-12-19 they were removed. Do not bring a hand back unless the owner asks.

What is true now:

- The held dart (`view-fp.js`, `fpscene.js` `heldPose`) sits where the finger is, the same place, tilt and size it had
  with the hand hidden. It comes up at once: nothing waits for a mesh. The names left are about the dart:
  `FP.HELD_Z`, `FP.HELD_ROLL`, `heldPose`, `drawHeldDart` (the 2D drawing used where there is no WebGL2).
- The dart comes up only for the person at this screen. `play.js` sends `m.mine` (false on the computer's turn) and
  `view-fp.js` brings a dart up only when it is true, or when this iPad may throw. During the computer's visit no dart
  waits at the bottom of the lane while the help line reads "The computer is throwing." `play.offered` (read only, for
  checks) says whether the view is offered a dart at the last frame. The model's `m.hand` keeps its name: it is the
  held dart's place, and the Classic view draws from it too.
- Help lines in first person: "Put a finger on the dart and flick toward the board. A harder flick lands higher." and
  "Rest a finger on the dart and move it to aim: the ring on the board follows. Then flick toward the board."
- Gone: `handmesh.js`, `handworker.js`, `dev/darts-hand.html` and `dev/darts-hand.js`,
  `tools/recroom-darts-hand-test.mjs`; in `view-fp3d.js` the hand and sleeve shaders, the mesh build, the bones, the
  fingers' shade on the barrel (`uPads`) and the per-room fill light for the hand; in `fpscene.js` the hand's motion,
  its top and the elbow; in `view-fp.js` the lean, the elbow, the hold for the mesh and the lowering below the score
  chip; in `play.js` `play.hand`, `play.setHand` and the saved choice `recRoom.darts.hand.v1` (an old value left in
  storage is never read), and `m.chipFloor`. The menu button for it is gone from `index.html` and `main.js`.
- Tests: `recroom-darts-style-test.mjs` checks that `play.hand` and `play.setHand` do not exist in either view,
  that nothing about a hand is saved, that a dart is offered to the view on the person's turn and not on the
  computer's, and that no module in `games/darts/` exports a name with "hand" in it. `recroom-darts-fp3d-test.mjs`
  checks that `fpscene.js` and `view-fp3d.js` export nothing for a hand, an elbow, a sleeve or skin and that a dart to
  draw carries no hand pose.
- The Classic view is untouched.

## As built: Cosmic: the sky on the wall, the sides and the floor, and hit effects (2026-12-24)

The owner chose four of seven suggestions: "build the darts wall, sides, floor and hit effects". Not chosen, and left as they were: art on the board's face, new flights or a trail on the dart, a new scoreboard. Pub and Arcade are untouched (all 48 canvases compared match the old pixels).

- **Wall:** the collection's drifting nebula, a galaxy and stars behind the board, dimmer close round it. Shooting stars pass behind the board, never across its face.
- **Sides:** the same sky fills the bands left and right of the play column, also on a phone and in landscape.
- **Floor (First person):** dark glass panes over the sky, with a glowing neon bar as the throw line. The Overhead floor is unchanged.
- **Hits:** a small burst (0.5 s) under the dart; a bigger one (0.9 s) for a treble 20 or the 50 bull; a 180 sends shooting stars out from behind the board for 2 s. A miss, a bounce-out and a bust get nothing. The outer bull (25) gets the small burst.
- **Files:** new `games/darts/cosmic.js` (29 KB; exports `COSMIC_MOTION`: 1 as shipped, 0 still, 2 double), loaded on demand the first time the scene is Cosmic and listed in `sw.js`; hooks in `view.js` and `view-fp.js`. `play.js` passes the view the last scoring dart, the time of a 180 and the room's position; rules, turns, messages and sounds are unchanged. The first load grows by 3.7 KB. `setup-art/darts-cosmic.jpg` is retaken.
- The sky is capped near 30 pictures a second. Reduced motion: a still sky and only a brief glow on a hit.

**Checked (2026-12-24):** the nine darts test files (lead and builder) and the smoke test; both views in headless Chrome at 820 x 1180, on a phone size and on the two-device dev page (builder). Both views held 60 frames a second before and after on the Mac; script time for an idle frame went from about 0.45 to 0.55 ms (Overhead) and 0.55 to 0.7 ms (First person). **Not checked:** an iPad, Safari, a real paired two-device game, a device without WebGL2 or a lost graphics context, the table in the middle of a turn.

**Known weak points:** on two devices only the wall's corners show sky. The Overhead floor looks like a plain slab between the bright sides. One stall of about 0.2 s during the opening, not compared with the old version.

