# Rec Room, game five: Cornhole. Interface contract

Requirements: `docs/rec-room/PRD-cornhole.md`. The room, turns, pairing and
tickets: `docs/rec-room/CONTRACT.md` (sections 1, 18, 29 to 35). This file
fixes the names and shapes the separately written files share. If something
here turns out wrong, say so in your report; do not quietly change a shared
name.

## 0. What the lead decided on top of the PRD

- **Real-time 3D** (CONTRACT.md 34.6, the user's standing rule): the yard, the
  board and the bags are drawn with hand-written WebGL2, no library. The bags
  are small soft bodies in a deterministic 3D simulation, so landing flat,
  flopping, sliding, sagging over the hole's lip and dropping in all come from
  the physics, not from drawn animation.
- **One camera, two iPads.** A pinhole camera stands behind and above the
  thrower. Its picture is the lane frame of CONTRACT.md section 1 (W by
  L = 2H + G px, thrower at the bottom). Each iPad shows its part of that one
  picture, so the board sits on the far iPad and a bag crosses the seam in the
  air. The table turn rotates the picture, as in every Rec Room game.
- **The world is in metres** and does not depend on any screen. The throw is
  squeezed (the board's front edge is 0.55 m past the foul line); the board is
  real size. Gravity is tunable and lower than real so the short throw hangs.
- **A foul bag is never thrown.** A bag carried slowly over the foul line drops
  at the line and is taken away; it counts 0 and the turn is used. (A fast flick
  that crosses the line is a throw let go at the line: section 6.)
- **First thrower:** seat 0 (whoever opened the table) in the first match; on a
  rematch the other seat. In later rounds, whoever scored last round; after a
  wash, the same seat as the round before (PRD 4.1).

## Rules for everyone

- Plain ES modules, no build step, no dependencies, no image files, no web
  fonts. Code style as in `public/recroom/*.js` (2-space indent, single quotes,
  semicolons, JSDoc on exports, comments that say why).
- Only touch the files your package lists. Do not edit another game's files,
  any Air Hockey file (`public/*.js`, `public/index.html`, `public/style.css`,
  `public/sw.js`, `server.js`), or the lead's files. Ask for a change in your
  report.
- Do not commit, stage, or run any git command that changes anything.
- `sim`, `rules`, `throw`, `bot`, `table`, `tuning`, `camera` are pure: no DOM,
  run under plain `node`. Tests are `node tools/<name>.mjs`, print `ok` /
  `FAIL` lines and exit 1 on a failure (style: `tools/recroom-bowling-test.mjs`).
- Art and sound packages may look at their own dev page with headless Chrome
  on their own port (section 12). Nobody uses the user's browser or port 8080.
- No real company's bag or board logos. No lawn-game brand names.
- The existing tests must keep passing untouched (`node tools/recroom-*.mjs`).
- Write in plain words in anything a player reads. No em dashes in player text.

## Files

| File | Owner |
|---|---|
| `games/cornhole/tuning.js`, `games/cornhole/camera.js` | lead (written: read them) |
| `games/cornhole/sim.js`, `tools/recroom-cornhole-test.mjs` | package A |
| `games/cornhole/rules.js`, `games/cornhole/throw.js`, `tools/recroom-cornhole-rules-test.mjs`, `tickets/payout.js` (add `cornhole`), `tickets/fanfold.js` (add a paper), `tools/recroom-tickets-test.mjs` (add cases) | package R |
| `gl/kit.js`, `games/cornhole/view.js`, `bagmesh.js`, `board.js`, `theme.js`, `props.js` (stub), `dev/cornhole-art.html`, `dev/cornhole-art.js` | package V |
| `games/cornhole/sounds.js`, `dev/cornhole-sounds.html`, `dev/cornhole-sounds.js`, `tools/recroom-cornhole-sound-check.mjs` | package C |
| `lobby.js`, `index.html`, `style.css` | package L |
| `games/cornhole/table.js`, `tools/recroom-cornhole-duo-test.mjs` | package T (after A and R) |
| `games/cornhole/bot.js`, `tools/recroom-cornhole-bot-test.mjs` | package B (after A and R) |
| `games/cornhole/props.js` (the real one), `dev/cornhole-art.*` additions | package D (after V) |
| `games/cornhole/play.js` | package P (after T, B, V, C) |
| `main.js`, README, this contract | lead |

All paths are under `public/recroom/` unless they start with `tools/` or `docs/`.

## 1. Frames and units

- **World** (metres, seconds): `x` to the thrower's right, `y` forward from the
  foul line (`y = 0`) toward the board, `z` up from the grass (`z = 0`). The
  thrower is at negative `y`. The sim, the throw and the bot work only here.
- **Picture** (lane frame, CONTRACT.md section 1): `u` across `0..W`, `v` down
  `0..L`, the thrower's edge at `v = L`. `camera.js` maps world to picture and
  back. `lane.js` maps picture to room to this device's screen, with the
  table's turn; the sim never rotates anything.
- Seats and bag owners are `0` or `1`. Times between modules are milliseconds
  on the `performance.now()` clock unless a name ends in `S`.

## 2. `tuning.js` (lead, written)

`REF_W, REF_H, WORLD, TUNING, TUNING_META, sanitizeTuning(obj),
yardGeometry(tuning) -> geo, deckZ(geo, y), BAG_STYLES, DEFAULT_STYLES, LOOKS`.
Read the file: every number has a comment. `geo` holds the board's box
(`boardX0..X1, boardY0..Y1, boardZ0..Z1`, `slope`, the deck's unit normal
`(0, ny, nz)` and up-slope unit vector `(0, ty, tz)`), the hole (`holeX, holeY,
holeZ, holeR`), the bag (`bagSide, bagN, bagR`), and the hand (`handZ,
holdMaxX, holdMaxY, bagsEach`). A package that needs a new tuning number adds
nothing to this file: it lists the key, default, range and label in its report
and uses `num(tuning.key, default)` meanwhile.

## 3. `camera.js` (lead, written)

```js
soloWorld(h) -> { W, H, G }             // one iPad: the picture is one screen
makeCamera(cfg, tuning, 'duo' | 'solo') -> cam
project(cam, x, y, z, out?) -> { u, v, d }      // d: depth, metres
unproject(cam, u, v, z, out?) -> { x, y, z, ok } // the world point at height z under a picture point
scaleAt(cam, x, y, z) -> picture px per metre
handZone(cam) -> { rackY, holdMinY }    // where the thrower's bags wait, how far back a bag may be carried
pictureMatrix(cam, near?, far?, out?) -> Float32Array(16)  // world -> picture clip (frame = -1..1)
screenMatrix(lane, cw, ch, out?) -> Float32Array(16)       // picture clip -> this device's clip (role, size, table turn)
mul4(a, b, out?)
```

Draw the world on a device with `mul4(screenMatrix(lane, cw, ch), pictureMatrix(cam))`.
The scene goes on beyond the picture frame (during the table turn and on a
wide window the corners show), so the ground must reach well past it.

## 4. `sim.js` (package A)

Pure and deterministic: no DOM, no `Math.random`, no `Date`, no trig in the
step; only `+ - * /` and `Math.sqrt`, in a fixed order, so two iPads fed the
same throws from the same state stay identical to the last bit.

```js
export const DT = 1 / 120;            // one step, seconds (the sim may substep inside it)
export const ST = { AIR: 1, LIVE: 2, REST: 3, HOLE: 4 };
export const N = WORLD.bagN * WORLD.bagN;   // particles per bag
export function createSim(tuning) -> sim
```

| Member | Meaning |
|---|---|
| `geo` | `yardGeometry(tuning)`; replaced by `setTuning(tuning)` (allowed only with no bag moving) |
| `bags` | live array, read only for callers: `{ id, owner, st, p: Float64Array(3N), q: Float64Array(3N), touched, airmail, ground, restS }`. `p` positions (x, y, z per particle, row by row across the bag), `q` velocities. `touched`: it has been on the deck top. `ground`: a particle is on the grass now. |
| `tick` | integer count of steps taken |
| `moving` | true while any bag is `AIR` or `LIVE` |
| `wind` | sideways acceleration on particles that touch nothing, m/s² (+x); `setWind(ax)` |
| `throwBag(shot)` | adds an `AIR` bag and returns it. `shot = { owner, x, y, z, vx, vy, vz, wx, wy, wz, c, s }`: centre and velocity, angular velocity (rad/s, world axes; `wz` is the flat spin), and the cosine and sine of the bag's yaw. The bag starts flat (normal up), its rows along the yaw. Each particle gets `v + w × r`. |
| `step()` | advance by `DT`. Returns an array of events, valid until the next call (below). |
| `result(id)` | `'hole'`, `'board'` or `'ground'` for a bag as it lies now (section 4.2) |
| `results()` | `[{ id, owner, result, airmail }]` for every bag |
| `centre(id, out?)` | `{ x, y, z }` mean of its particles |
| `clear()` | remove every bag |
| `getState()` / `setState(s)` | plain JSON, enough to carry on bit for bit: `{ tick, nextId, wind, bags: [[id, owner, st, flags, restS, [p...], [q...] or 0], ...] }`. Velocities are omitted (0) for a resting bag. |

### 4.1 The model

- A bag is an `bagN × bagN` grid of particles of radius `geo.bagR` and equal
  mass, held by distance constraints (XPBD or plain PBD): structural along rows
  and columns, shear across each cell's diagonals, and bend (every second
  particle along rows and columns). Cloth stretches hardly at all, so
  structural and shear are stiff against lengthening; against shortening and
  for bend the stiffness comes from `tuning.bagStiff` (a real bag crumples and
  drapes, but holds a rough square). The result must behave like a filled
  cloth bag about 15 cm square and 4 cm thick, not a plate and not a rag.
- Gravity `tuning.gravity`. Wind acts only on particles in no contact.
- **Deck:** the tilted rectangle of `geo`, a slab `boardThick` thick, with a
  round hole. A particle collides with the deck's top (and its underside, so a
  bag under the board stays under), with the hole's rim (the nearest point of
  the rim circle: a bag can hang on the lip and sag in) and with the deck's
  outer edges. No tunnelling at any speed a throw of `tuning.maxRange` can
  reach: substep, and sweep the particle's path against the deck plane.
- **Grass:** the plane `z = 0`, friction `grassFriction` (a bag stops almost
  where it lands) and almost no bounce.
- **Bag on bag:** particle to particle between different bags, friction
  `bagFriction`. A later bag must be able to push an earlier one up the deck,
  into the hole, or off the board, and to come to rest lying on another bag.
- Friction is Coulomb (`boardFriction` on the deck). The deck's slope pulls a
  bag down it by gravity; `slopePull` multiplies that pull (1 is physical).
- Landing: restitution `tuning.bounce`. A flat spin calms the landing:
  restitution and the scatter of the first contact are scaled down with the
  bag's spin about its own normal at first contact, by `tuning.spinEffect`.
  A tumbling bag lands on an edge, flops and bounces more by itself.
- **Through the hole:** a bag whose every particle is below the deck's
  underside and that passed through the hole circle becomes `HOLE`: it falls to
  the grass under the board, takes no further part in collisions with bags on
  the deck, and stays `HOLE`. `airmail` is true when it went in without ever
  resting on the deck top (`touched` false; grazing the rim is allowed).
- **Rest:** a bag is `REST` once all its particles have been slower than a
  small speed for 0.35 s; a sleeping bag wakes when hit. When every bag is
  `REST` or `HOLE`, positions are rounded to 1e-5 m (so the state is compact
  and both iPads hold the same digits) and the `rest` event fires. A bag still
  moving after `tuning.maxFlightS` seconds since the last throw is frozen.
- Bags far outside the yard (|x| > 3, y < -1.5 or y > 5) are frozen on the grass.
- Speed: a full yard (8 bags) in the worst case costs under 2 ms per `step()`
  on a desktop. Sleeping bags cost almost nothing.

### 4.2 Results

- `'hole'`: `st === ST.HOLE`.
- `'board'`: not `HOLE`, no particle of it touches the grass, and at least one
  particle is supported by the deck top or by a bag that is itself `'board'`.
- `'ground'`: everything else (on the grass, or hanging off the board and
  touching the grass: the real rule).

### 4.3 Events from `step()`

`{ type: 'land', id, on: 'board' | 'grass' | 'bag', speed, x, y, z }` (a bag's
first contact, and any later impact harder than about 0.8 m/s, at most one per
bag per 80 ms); `{ type: 'scuff', a, b, speed }` (bag meets bag, closing speed
over 0.3 m/s, same rate limit per pair); `{ type: 'hole', id, owner, airmail }`;
`{ type: 'off', id }` (a bag that was `'board'` is now `'ground'`);
`{ type: 'rest' }` (everything has come to rest: fired once per throw).

### 4.4 The test (`tools/recroom-cornhole-test.mjs`)

Determinism (two sims, the same eight throws, `JSON.stringify(getState())`
equal at every 30th step and at the end); `setState(getState())` mid-flight
carries on identically; a bag dropped flat on the middle of the deck rests
there and is `'board'`; dropped over the hole it goes in and is `airmail`;
landed short of the hole with forward speed it slides in and is not `airmail`;
a bag resting just below the hole is pushed in by a second bag; a bag can come
to rest hanging on the lip and a later bag knocks it in; a hard bag knocks an
earlier one off the side (`off`); a throw onto the grass is `'ground'`; a bag
hanging off the front edge and touching the grass is `'ground'`; no particle is
ever inside the deck slab or under the grass after a step (checked every step
of every scenario, including the fastest throw); everything rests within
`maxFlightS`; a table of where a flat-spinning throw stops for ranges 0.9 to
2.0 m (printed, so the lead can judge the slide); a no-spin throw scatters more
than a full-spin one (spread of rest positions over a set of throws); timing.

Use `launch()` from `throw.js` if it exists when you write the test, else build
shots by hand (section 6 gives the formula).

## 5. `rules.js` (package R)

```js
export const TARGET = 21;
export const SOLO_ROUNDS = 8;
export function scoreRound(results, players) -> summary
export function createMatch({ players = 2, firstSeat = 0, wind = false } = {}) -> match
```

`results` is `sim.results()` plus fouls: `[{ owner, result: 'hole' | 'board' |
'ground' | 'foul', airmail }]`.

`summary = { holes: [h0, h1], boards: [b0, b1], airmails: [a0, a1], raw: [r0,
r1], net, scorer, wash, fourBagger: [bool, bool] }`: `raw` is 3 per hole plus 1
per board; with two players `net = |r0 - r1|` goes to `scorer` (the seat with
more, or `null` on a wash); with one player `scorer = 0` and `net = raw[0]`.
`fourBagger[s]`: all four of that seat's bags are holes.

`match`: `players`, `round` (from 1), `turn` (the seat to throw), `first` (this
round's first thrower), `left: [n, n]` (bags not yet thrown this round),
`thrown` (throws in the whole match, the message counter), `scores: [a, b]`,
`over`, `winner` (seat, or `null`), `windOn`, `wind` (this round's breeze,
m/s², set by the table), `styles: [i, j]` (indexes into `BAG_STYLES`),
`history: [summary + { round, scores }]`, `fouls` (this round's fouled bags,
as results), and

- `canThrow(seat)`: not over, `seat === turn`, `left[seat] > 0`.
- `onThrow(seat, { foul } = {})`: uses one bag; a foul is remembered for the
  round's results. Does not change `turn`.
- `onRest()`: after the bag has come to rest (or at once after a foul):
  returns `{ roundDone }`; when the round goes on, `turn` passes to the other
  seat if it has bags left (two players), else stays.
- `endRound(results)`: scores the round (adds the remembered fouls), updates
  `scores`, `history`, `over`, `winner`, and returns the summary with `round`,
  `scores`, `over`, `winner`, `nextFirst`. Two players: over when a score is
  `>= TARGET` at the end of a round (cancel scoring means only one can be).
  One player: over after `SOLO_ROUNDS` rounds; `winner` is `null`.
- `nextRound()`: `round += 1`, `left` refilled, `first = turn = nextFirst`.
- `setStyle(seat, i)`: returns false (and changes nothing) when the other seat
  has `i`.
- `stats(seat)` -> `{ points, holes, airmails, fourBaggers, rounds }` over the
  match, for the tickets.
- `reset({ firstSeat })`, `getState()`, `setState(s)` (plain JSON).

Test (`tools/recroom-cornhole-rules-test.mjs`): cancel scoring, wash, who
throws first after a score and after a wash, alternate bags, a foul uses the
bag and counts 0, 21 or more ends it only at a round's end, four-bagger, the
solo eight rounds and total, state round trip.

## 6. `throw.js` (package R)

The flick in picture px in, a shot for `sim.throwBag` out. Pure.

```js
export function launch(t, geo, tuning) -> shot
// t: { x, y, range, aim, spin, roll } the abstract throw:
//   x, y   where the bag leaves the hand (metres; z is geo.handZ)
//   range  metres it would fly, along the ground, to come down to z = 0.2 (about mid-deck height)
//   aim    sideways slope of the throw: dx per dy (0 is straight up the yard)
//   spin   -1..1 flat spin (sign: which way it turns)
//   roll   0..1 a number that picks which way a tumbling bag tips (any stable hash; the bot draws it)
// shot: { x, y, z, vx, vy, vz, wx, wy, wz, c, s, spin } (no owner: the table adds it)
export function createThrow({ cam, geo, zone, tuning, solo, onHold, onShot, onFoul, onLift, onCancel }) -> thrower
```

`launch`: direction `d = normalize(aim, 1)`; loft `tuning.loftDeg`; speed from
the range by the closed form for a throw from height `handZ` landing at 0.2:
`v² = g R² / (2 cos²φ (R tanφ - (0.2 - handZ)))`, range clamped to
`0.2 .. tuning.maxRange`. `wz = spin * spinRate`. Tumble
`(1 - |spin|) * tumbleRate` about a level axis that is mostly sideways (the bag
goes end over end), tipped by `roll`. `c, s`: the bag's rows lie along the
throw. Trig is fine here (it is not in the sim's step); the two iPads never
both compute a shot: the thrower's device sends the numbers.

`createThrow` follows `games/bowling/throw.js` (read it): `down(u, v, tMs)`,
`move(u, v, tMs)`, `up(tMs)`, `cancel()`, `enabled`, `held`, `setCamera(cam,
geo, zone, tuning)`. It keeps its own samples (copy the least-squares velocity
from `flick.js`; do not import `createFlick`, whose geometry is a 2D lane).

- `down` takes a hold anywhere in the thrower's part of the picture (the
  caller decides whether the touch is on a bag). While held, `onHold(x, y, z)`
  gives the bag's world place under the finger: `unproject(cam, u, v, handZ)`,
  clamped to `|x| <= holdMaxX`, `zone.holdMinY <= y <= holdMaxY`.
- A finger carried past the foul line (`y > 0`) while holding: with
  `tuning.foulOn`, a finger moving slower than a shot (`minShotSpeed`) is a
  foul: `onFoul(x, y)` and the hold ends (no shot). A flick still on the glass
  as it crosses at shot speed is a throw let go at the line (changed after QA:
  there are only about 270 px behind the line on one iPad, less than a flick
  for the hole needs). Without `foulOn`, the bag always releases there as a
  normal throw or a set-down.
- `up`: release velocity over the last `flickWindowMs`, in picture px/s. Speed
  in screen heights per second: `sp = |vel| / H * flickGain` (`H = cam.L / 2`
  for two iPads; on one iPad the picture is squeezed, so `sp = |vel| / cam.L *
  flickGain / soloFlick`... choose the form so that `soloFlick = 0.6` means the
  same finger speed throws 0.6 as far on one iPad as the two-iPad maths would
  give, and say which in a comment). Slower than `minShotSpeed`, or not moving
  up the picture: `onLift(x, y)` (a set-down). Otherwise `range = powerRange *
  (sp / powerSpeed) ^ powerCurve`, `aim = aimGain * (du / -dv)` of the release
  direction (clamped to about ±0.7), `spin` from the finger's curve exactly as
  bowling's `spinFor`, `roll` from a small hash of the release samples, and
  `onShot(launch(...))`.

Test (in the rules test file): a faster flick throws farther; `powerSpeed`
straight up the picture gives `powerRange` (check by integrating the shot's
ballistic path to z = 0.2); a sideways flick aims that way; a curved stroke
spins, a straight one does not; a slow lift is `onLift`; crossing the line is
`onFoul`; holds clamp to the zone.

## 7. `bot.js` (package B, after A and R)

```js
export const LEVELS = ['easy', 'medium', 'hard'];
export function chooseThrow({ geo, tuning, zone, level, random, wind = 0 }) -> t   // the abstract throw of section 6
```

It always aims for the hole (no tactics): the ideal throw is found by search
against the real sim on an empty board (cached per tuning, never inside a
frame: a few hundred sim runs at most, done once), then a random error on
`range` and `aim` by level, like a person's (short, long, left, right). It
leans a little into a known wind. `random` is the table's seeded generator.
Rates on an otherwise empty board, 400 throws each, in the test: hard 45 to
55% in the hole and nearly always on the board; medium 22 to 32%; easy 8 to
15%, with some bags missing the board.

## 8. `table.js` (package T, after A and R)

One device's copy of the game: turn flow, the host / guest messages, the count
and the spin, with no DOM. Read `games/bowling/table.js` first and keep its
handling of `cfg`, `state`, `calib`, `sync`, `again`, the spin, `requestCfg`,
`setView`, `resync`, `onPeer`, the epoch, and the guest's hold-then-adopt.

```js
export function createCornholeTable({ mode, cfg, tuning, view, players, botSeat,
  turns, wind, send, rtt, peerPresent, random, now, on }) -> table
```

- `mode`: `'solo' | 'host' | 'guest'`. `players`: 1 or 2. `botSeat`: 1 or null.
  `turns`: the table turns to face each thrower (two iPads, pass and play);
  false against the computer and alone. `wind`: the breeze, which follows the scene (on in Backyard and Beach, off in Cosmic); the table keeps `match.windOn` in step when the host changes the scene, and the next round rolls by it.
- Members: `mode sim match lane cam zone cfg tuning epoch phase facing spinning
  calibOn lastTick still ready last count`, `localSeat()`, `canThrow(seat?)`,
  `throwBag(shot, seat?)`, `foul(seat?)`, `setStyle(i, seat?)`, `setReady(seat?)`,
  `again()`, `tick(now)`, `onMessage`, `onPeer`, `sync`, `resync`, `applyState`,
  `stateMsg`, `requestCfg`, `setView`, `setCalib`.
- `cam = makeCamera(cfg, tuning, solo ? 'solo' : 'duo')`, `zone = handZone(cam)`.
  `lane` as the other tables: role `'host' | 'guest' | 'solo'`.
- Phases: `'choose'` (each seat picks its bags and says ready), `'throw'`,
  `'fly'`, `'spin'`, `'count'` (the round's count shows for `countMs`), `'over'`.

Flow on the authority:

1. `'choose'`: `setStyle(i, seat)` (refused when the other seat has it),
   `setReady(seat)`. A bot seat takes the first free style and is ready at
   once. When every seat is ready: phase `'throw'`, event `turn`. A rematch
   (`again`) keeps styles and readiness and skips `'choose'`.
2. `throwBag(shot)` in `'throw'`: `match.onThrow`, `sim.throwBag({ ...shot,
   owner })`, phase `'fly'`, event `throw`, message `throw`. `foul()`:
   `match.onThrow(seat, { foul: true })`, event `foul`, then as a rest.
3. Each `tick` steps the sim in real time (fixed `DT`, at most 3 s made up
   after a hidden tab) and passes its events on with `seat` added.
4. On `rest`, after `restMs`: `match.onRest()`. Round not done: if `turns` and
   the next seat is not the one the table faces, `'spin'` then `'throw'`; else
   `'throw'` (event `turn`; a still table keeps the 400 ms beat of CONTRACT.md
   section 29). Round done: `summary = match.endRound(sim.results())`, `last =
   summary`, phase `'count'`, event `round`. A `state` message at each change.
5. `'count'` for `countMs`: then `over` (event `over`) or `sim.clear()`,
   `match.nextRound()`, a new wind when the option is on (`(2 random() - 1) *
   windMax`, at least 30% of `windMax` in size; 0 when off), event `cleared`,
   then spin or throw as in 4.
6. `again()`: a new match, the other seat first.

A guest runs its own throw at once and sends `throw`; runs the host's `throw`
when it comes; adopts the host's `state` whole once its own bags rest (or after
1500 ms), raising the events the host raised from what changed, plus `adopt`.
The host takes a guest's `throw`, `foul`, `style` or `ready` only in the right
phase, for seat 1, with `msg.e === epoch` and (for a throw or foul)
`msg.n === match.thrown`; otherwise it answers with `state`.

Messages (`t`): `cfg { game: 'cornhole', W, H, G, tuning, wind }`, `state
{ epoch, phase, facing, match, sim, last, count: { elapsed } | null, spin,
calib, ready }`, `throw { e, n, shot }`, `foul { e, n }`, `style { e, seat, i }`,
`ready { e, seat }`, `sync`, `again { e }`, `calib { on }`.

Events (`on(type, data)`): `cfg`, `cancelInput`, `notice { text }`, `calib
{ on }`, `style { seat, i }`, `ready { seat }`, `throw { seat, local, shot }`,
`foul { seat }`, every sim event with `seat` added (`land`, `scuff`, `hole`,
`off`, `rest`), `round { summary }`, `cleared`, `turn { seat }`, `spin { durMs,
delayMs }`, `over { winner, scores }`, `restart`, `adopt`.

New geometry or tuning (`requestCfg`) is applied only in `'choose'`, `'throw'`
or `'over'`; a tuning change that alters the sim clears nothing that lies on
the board unless the hole size changed (then the round's bags are cleared and
the round restarts with the same thrower).

Test (`tools/recroom-cornhole-duo-test.mjs`, in the style of
`recroom-bowling-duo-test.mjs`): two tables joined by a queue with a fake
clock and adjustable delay. A whole match ends with equal sims, matches and
phases on both; the table faces the right seat for every bag; the round's
first thrower follows the rules; a guest throw out of turn is refused and put
right; a lost `state` is recovered by `sync`; a guest that joins mid-flight,
mid-count and mid-spin lands in step; styles cannot clash; `again` from either
side; a cfg change mid-flight waits; solo with one player (eight rounds), with
two (pass and play, turning) and with a bot seat (not turning); fouls.

## 9. The view (package V): WebGL2, hand-written

### 9.1 `gl/kit.js` (shared with later games: keep it general)

A small WebGL2 helper with no game in it: context creation (antialias, alpha
false, `powerPreference: 'high-performance'`, context-loss safe), `program(vs,
fs)` with cached uniform locations, `mesh({ position, normal, uv, index,
dynamic })` -> VAO wrapper with `update(attr, data)` and `draw(program)`,
`texture(canvas | ImageData, { mipmap, repeat, srgb })`, a depth-only
framebuffer for a shadow map, `mat4` helpers the camera file lacks (ortho,
lookAt, invert, transpose, normal matrix), mesh builders (box, plane grid,
rounded box, cylinder, tube along a path, lathe), a tiny seeded noise for
painting textures on a 2D canvas. Everything disposable; no leaks on resize.

### 9.2 `view.js`

```js
export function createView({ canvas, tuning, look = 0 }) -> view
view.resize(cw, ch, dpr)          // CSS px and device pixel ratio (cap the backing store at dpr 2)
view.setScene(geo, cam, zone)     // the yard and the camera (again after a tuning or size change)
view.setLook(i)                   // the board's paint scheme
view.draw(model, now)             // one frame
view.pick(model, sx, sy)          // screen px -> { kind: 'rack', index } | null (which waiting bag is under the finger)
view.dispose()
```

`model` (built by the runner each frame; the view keeps no game state):

```js
{
  lane,                 // lane.js lane: role, size, angle (use screenMatrix(lane, cw, ch))
  bags: sim.bags,       // p read directly; draw every bag, HOLE ones too (they drop under the deck)
  styles: [i, j],       // BAG_STYLES index per owner
  rack: [{ owner, x, y, yaw, lift }],   // bags waiting at the thrower's end (lying flat on the grass)
  rackOther: n,         // the other seat's bags still to throw this round, drawn as a neat pile off to the side of the thrower's end
  held: { owner, x, y, z, yaw, tilt } | null,    // the bag under the finger
  dropped: { owner, x, y, t01 } | null,          // a fouled bag falling limp at the line and fading
  wind: number,         // m/s^2, for the flag and the lights' sway
  foulFlash: 0..1,      // the foul line lit
  holeGlow: 0..1,       // a warm pulse in the hole after a bag drops
  timeS,                // seconds, for sway and idle motion
  reducedMotion: bool,
}
```

What it must look like (PRD section 6; the user's standing note: "make sure
the wood ... look[s] realistic"; Rec Room is about realism):

- **Dusk backyard.** Short, slightly uneven grass with real colour variation
  (clumps, worn earth by the foul line and in front of the board, a few fallen
  leaves), lit by a low warm key light from behind the thrower and a cool
  dusk-blue sky fill, plus warm pools from the string lights (`props.js`). The
  dusk is in the light: no sky is ever in frame.
- **The board.** A real cornhole board: a plywood deck with visible grain
  through worn semi-gloss paint (three schemes from `LOOKS`, no logos), a
  bevelled hole with the raw ply edge showing and darkness inside, a 2x4 frame
  under it, folding legs at the back, scuffs where bags land and slide, a
  soft sheen from the lights. `board.js` builds its meshes and paints its
  textures (2D canvas, seeded, the same every time).
- **The bags.** `bagmesh.js` turns a bag's `bagN × bagN` particles into a
  smooth, plump cloth pillow: a subdivided surface through the particles for
  the top, the same offset down by the bag's thickness for the bottom, pinched
  together at the seam all round, with normals from the surface. Duck-cloth
  weave in the texture, a stitched seam, the style's colour and pattern
  (`BAG_STYLES`: plain, stripe, check, star, ticking), slight dirt. It must
  read as a bag of corn that sags over an edge, not a tile.
- **Shadows.** One shadow map from the key light, soft (PCF), on the grass,
  the board and the bags; a contact shadow under each resting bag. The moving
  shadow under a bag in flight is how the player reads its height: it must be
  clear on both grass and deck.
- **The foul line.** A chalk or spray line across the grass at `y = 0`,
  uneven as on real grass; it glows red briefly with `foulFlash`.
- The waiting bags (`rack`), the held bag and the other seat's pile are drawn
  with the same bag mesh (a flat or slightly slumped pose made by the view).
- 60 fps on an iPad at dpr 2 with eight bags; nothing allocated per frame.
  When nothing has changed since the last frame (no motion, no sway with
  reduced motion) the view may skip the draw.

`props.js` (stub by V, real by package D): `createProps(kit, geo) -> { draw(pass,
uniforms, model), lights: [{ x, y, z, r, g, b }], dispose() }`. V defines the
exact pass and uniform interface in a comment at the top of the stub and calls
it for the shadow pass and the colour pass. V's stub returns six warm bulbs on
a line across the yard at z = 2.2 as `lights` and draws nothing.

`theme.js`: the palette (grass, paint schemes, bag cloth colours as RGB), the
fonts and CSS colours the runner's HUD uses (dusk yard, chalk scoreboard: it
must not look like the walnut bar, the arcade or the bowling alley).

`dev/cornhole-art.html`: the style page. The yard at 820 × 1180 in three
framings (the thrower's iPad, the far iPad, one iPad), the three paint
schemes, all six bag styles lying on the deck, a bag hanging on the lip, a
pile of bags, a bag in the air with its shadow, a slow replay of a throw run
through the real sim when `sim.js` exists (else a canned arc), fps shown.

## 10. `sounds.js` (package C)

```js
export function createCornholeSounds(audio) -> sounds   // plays into audio.output ({ ctx, out } or null), as games/bowling/sounds.js
sounds.pickup()            // cloth and corn shifting as a bag is lifted
sounds.whoosh(speed01)     // the throw
sounds.thud(speed01)       // bag on the wooden deck: a hollow knock with the corn's rattle
sounds.grass(speed01)      // a soft landing on grass
sounds.scuff(speed01)      // bag on bag
sounds.slide(speed01)      // call each frame a bag slides on the deck; 0 stops it (a soft hiss)
sounds.hole(airmail)       // the hollow drop through the hole and onto the ground under the board
sounds.foul()              // a low buzzer-free "no": two soft wooden knocks
sounds.call(kind)          // 'cornhole' | 'airmail' | 'fourbagger' | 'wash' | 'win' | 'lose': a short sting under the big words
sounds.crickets(on)        // evening crickets and a far-off yard, quiet, looping, under everything
sounds.dispose()
```

Synthesised (no files), baked once where that is cheaper, never throwing,
silent while sound is off or locked. `dev/cornhole-sounds.html` auditions each
one at three strengths, with crickets on and off. The page also lists, as
text, what a recorded CC0 replacement for each would need to be (the user must
download any recordings himself). `tools/recroom-cornhole-sound-check.mjs`:
the module loads under node with a fake `audio`, every call is safe with
`audio.output` null.

## 11. `lobby.js`, `index.html`, `style.css` (package L)

- `GAMES` gains `'cornhole'`, with a card in the picker (name "Cornhole",
  sub-line "Bags, a board and a backyard"), offered for every way (two iPads,
  on your own, pass and play).
- Setup for cornhole: no "First to" (it is always 21) and no frames. A
  **Breeze** choice, off or on (`#setup-wind`, buttons with `data-wind="off|on"`),
  default off, with the note "A breeze drifts the bags a little." On your own
  it asks "Play": "For a high score" or "The computer" (reuse `#setup-solo`),
  and shows the level row only for the computer.
- Settings gain `wind` (boolean, default false) and `cornSolo` (`'score' |
  'bot'`, default `'bot'`), sanitised and saved like the rest.
- The session and the room's choice gain `wind: boolean` (false for the other
  games). Session for cornhole: `{ ..., game: 'cornhole', bot: level | null,
  pass: boolean, wind }`.
- The room (two iPads): the picker's own options are used, as for the others.
- Nothing about the other games changes.

## 12. Looking at your own drawing

```bash
cd public && python3 -m http.server <your port> >/dev/null 2>&1 &
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars \
  --enable-unsafe-swiftshader --use-angle=swiftshader --window-size=820,1180 --virtual-time-budget=4000 \
  --screenshot=<scratch>/shot.png "http://localhost:<your port>/recroom/dev/<page>.html?..."
```

Ports: V 8194, C 8195, D 8196, P 8197. WebGL2 needs a GL backend in headless
Chrome: if the flags above give a blank canvas, try `--use-angle=metal` or
drop `--headless=new` flags one at a time, and say what worked in your report.
Then read the PNG and judge it as the user would. Stop your server
(`pkill -f "http.server <your port>"`) before you report. Screenshots go under
the scratch directory your brief names, never in the repo.

## 13. `play.js` (package P) and `main.js` (lead)

`games/cornhole/play.js` exports `createPlay(o)` with the members
`games/bowling/play.js` has (`frame`, `backgroundTick`, `resize`, `restart`,
`setTuning`, `resetTuning`, `requestCfg`, `setCalib`, `underWay`, `onMessage`,
`onPeer`, `sync`, `resync`, `applyState`, `clearBest`, `best`, `tuning`,
`tuningMeta`, `lastTick`, `dispose`, `looks`, `look`, `lookLabel`, `setLook`,
`game`, `table`, `sim`, `match`, `lane`), and takes the same options plus
`wind`. It makes its own WebGL canvas over the shell's 2D canvas (which it
clears and leaves alone), and a DOM HUD. Details are in the P brief, written
when the other packages have landed.

## 14. Tickets

`payout('cornhole', { points, holes, airmails, fourBaggers, won })`: 1 per
point scored ("12 for 12 points"), 2 per bag in the hole ("6 for three
cornholes"), 3 per airmail ("3 for an airmail"), 10 per four-bagger ("10 for a
four-bagger"), 3 for the win. Rates in `RATES.cornhole`. The paper: a new
`PAPERS.blue` (a faded sky blue ticket, dark ink, red serial) and
`PAPER_OF.cornhole = 'blue'`. These rates are the builder's proposal; the user
has not judged them.

## As built: tall screens (CONTRACT 38.2, worker CV, 2026-12-16)

On one device (`kind 'solo'`) a screen narrower than 820 : 1180 now gets a picture of its own shape.

* `camera.js`: `soloWorld(h, w)` is 820 : 1180 at that shape and wider (the old call `soloWorld(h)` is the same), and `w x h` when narrower, so the lane scale is 1 and the whole phone is the picture. `tallness(aspect)` is 0 at the reference shape and wider, 1 at `soloTallAspect` (0.46, a phone) and narrower, smoothstep between. `makeCamera` blends the four solo numbers with the four `soloTall*` ones by it (`cam.tall`), so there is no jump; the two-iPad camera reads none of them. Tall camera: pitch 36 degrees, depth 1.7 m, foul line at 0.80 of the height, board front edge at 0.54. On 375x812 the board is 251 px wide at the front (67% of the width), the hole sits at 0.26 of the height, the foul line at 0.80, the grass between line and board is 26% of the height, and the bags' row is under the line.
* The 12 m rule: no camera sees farther than 6.3 m past the line. 375x812, 390x844 and 430x932 all see ground to 6.3 m at the top edge, with a half-width of 1.49 m there (iPhone SE 375x667: 4.8 m, 1.40 m; the reference iPad: 3.6 m, 1.30 m; the two-iPad picture: 2.7 m, 0.62 m).
* The bags (`play.js layoutRack`): when `cam.tall > 0.3` the four wait in one row across the bottom, `RACK_DX` apart (closer, and staggered in depth, if the screen is narrower than four bags). The other player's pile (`model.pileAt`) lies at the right end of the foul line, above the row. `stackEdgeX` is unchanged and still safe when it finds nothing.
* Flick (`throw.js`): speed is still in screen heights per second, but a phone is twice as tall as it is wide, so on a tall camera `powerSpeed` is asked `soloTallSpeed` (1.5) times over and `powerCurve` is `soloTallCurve` (0.65), both blended by `cam.tall`. The computer calls `launch` in world units and the two-iPad and reference cameras have `tall` 0, so none of them move. Scripted flicks on a 375x812 screen starting 50 px above the bottom edge (accelerating finger, lifting at speed): 200 to 400 px in 100 to 160 ms release at range 0.8 to 1.5 m, all on the board; 260 px in 110 ms is range about 1.25 (board, or the hole when straight); 330 px or more in 100 ms is the hole; a very hard 480 px in 100 ms is 1.55 m, still the hole's end of the board. None is a foul (the run from the bottom edge to the line is 162 px, and a flick still moving as it crosses the line is released at the line as before).
* Scores (`hud.js`, `play.js`): on `tall >= 0.5` the scoreboard is a 66 px column at the left edge under the status bar (turned and at the bottom right for pass and play's far reader), with the score, the bags left, "Rd 1 of 8", this round's count, the breeze and Best (against the computer: both scores and whose throw, the `on` cell lit). It is pushed down past a ticket tag in that corner. iPads and the two-iPad play keep the top-middle strip. The count card sits on the grass in front of the board (0.72 of the height), the calls ride the board's front edge (0.50), the help is half way between the line and the board; the chooser is as before. In pass and play the far reader's copies are the same spots turned round, and when the table is turned for Player 2 Player 1's count goes behind the board.
* Tests: the rules test has the aspect, no-jump, 12 m, flick and duo-unchanged checks; the duo test has T12 (phone table, iPad table, duo table).

## As built: three places (CONTRACT 38.4, worker CA, 2026-12-16)

Cornhole can be played in the backyard (the default, unchanged to the pixel), an arcade or on a beach. Same board, bags, hole, paints and sim everywhere; only the ground, the scenery, the light and the ambience change.

* API. `theme.js` exports `PLACES = [{ id: 'yard', name: 'Backyard' }, { id: 'arcade', name: 'Arcade' }, { id: 'beach', name: 'Beach' }]`, `placeId(name)` (anything unknown is `'yard'`) and `PLACE_LIGHT` (the yard's entry is `LIGHT`, untouched). `createView({ ..., place })` and `view.setPlace(name)` at any time (cheap: it marks the view dirty; the next draw frees the old place's GPU things and builds the new one's, about 100 to 300 ms on a Mac); `view.place` reads it. Sounds: `sfx.setPlace(name)`, any time, safe with no audio; `sfx.place` reads it. `crickets(on)` is still the ambience switch, whatever the place; changing place while it plays crossfades.
* Files. `view.js` builds the place lazily as a "stage" (`makeStage`/`dropStage`); the yard's lawn and props are the old code moved, not changed. Arcade and beach are `arcade.js` and `beach.js`, each `createX(kit, geo, { glsl, light }) -> { clear, shadowBox, lights, update, drawGround, draw, dispose }`, sharing helpers in `placekit.js`. The view's lighting gained `uKPool` (a pool of key light: the arcade's lamp over the board; off for the others) and a `GROUND_KIT` GLSL block (under-board shadow, the hole's glow) the places' ground shaders use.
* Arcade: an invented 90s confetti carpet with a blacklight glow, a row of eleven glowing cabinets past the board with made-up names (STAR HOPPER, TURBO SNAIL, MOON MUNCH and others; screens run their own attract patterns), neon signs (PRIZES, REC ROOM, GAME ON) that flicker now and then, a prize counter with plush prizes on the left, a change machine, stools, a spilled cup of tokens, ticket strips, coloured spill light from the screens, white tape for the foul line. The breeze is a floor fan beside the board: it turns to blow the way the wind goes, spins faster and its three streamers stream farther with strength; with no wind it faces the thrower, still.
* Beach: dry and damp sand with wind ripples, footprints and a trampled throwing spot, a heel-scratched foul line, a wrack line of seaweed and shells, the sea with swash running up the wet sand and back every 7.4 s, breakers and lace foam, a low gold sun from the far right with long shadows, an umbrella, a striped towel and flip-flops, a blue cooler, bucket and spade, a sandcastle, a beach ball, driftwood, a few gulls standing about. The flag is a red and yellow beach flag. A bag that comes down on the sand (not the board, not the hole) kicks a little puff of dust and grains; none with reduced motion.
* Sound (`sounds.js`, all synthesised and baked here, nothing sampled): arcade = a low room tone, the mains hum, four machines' invented square-wave jingles far off on loops of different lengths, and now and then tokens dropping and a far bell; beach = surf on the same 7.4 s rhythm as the picture (two voices for width), a gusting breeze and far gulls. A bag off the board (`grass()`) is carpet in the arcade (a duller pat) and sand on the beach (softer, with a hiss of grains). The audition page has a place switch.
* Cost. Idle draws nothing; `update()` asks for a redraw at 20 fps for the surf, the fan and the flag, 30 fps during a neon flicker, 60 fps only while sand is in the air. Measured on the art page (headless Chrome on a Mac, Metal, solo 1640 x 2360, 200 forced draws): yard 5.9 ms, arcade 5.7 ms, beach 7.3 ms. Not measured on an iPad.
* Checks. The yard drawn by the new code over the old tree is pixel-identical to the old (solo and two-iPad, max difference 0). Switching place 45 times then 20 more round trips leaves the GL object counts where they started; dispose frees all. `tools/recroom-cornhole-sound-check.mjs` covers `setPlace`, the crossfade, every new baked sound (bands, seams, the surf's rise and fall, sand softer than grass, carpet duller). The art page (`dev/cornhole-art.html`) has Place, Table turn and Breeze controls and `&place= &angle= &wind= &range= &aim=` (a short `range` puts the replayed bag on the sand to see the puff).

## As built: scenes, the scoreboard at the player's edge, the board further out (CONTRACT-scenes.md, 2026-12-16)

**Scenes.** `tuning.js` exports `LOOKS = ['Backyard', 'Beach', 'Blacklight']` (these replace the paint names),
`LOOK_PLACE = ['yard', 'beach', 'arcade']`, `lookOfPlace(place)` and `startLook(o, saved)` (pure). A scene is the
place, the board's paint, the light and the ambience together: Backyard is the yard with the Sunset stripe paint,
Beach the beach with the Lake house paint, Blacklight the arcade room with the house lights off and a new fluorescent
paint. "Bare maple" is gone from `theme.js` SCHEMES. The place id stays `'arcade'` (the room, its sounds and
`sounds.setPlace` are as before); only its light, its glow and the carpet changed. Its name in `PLACES` is now Blacklight.

- `createPlay(o)`: `o.look` (integer 0..2) wins over the saved one (`startLook`); with no `look`, `o.place` maps
  (yard 0, beach 1, arcade 2); then the one saved under `recRoom.cornhole.look.v1` (authority only); then 0.
  `play.looks`, `play.lookLabel` ('Scene'), `play.look`, `play.lookName`, `play.setLook(i)` (the name, or `''`).
- One scene for both iPads, the host's. `table.js`: `table.look`, `table.setLook(v)` (authority; applies at once,
  emits `look`, sends `{ t: 'look', look }`), `table.askLook(v)` (guest; sends `{ t: 'look', look }` to the host).
  The host takes a guest's `look`, applies it and answers with `{ t: 'look', look }` to both ends (the answer also goes
  when the scene was already so). The guest changes only on the host's word. `cfg` carries `look` and, for an older
  peer, `place`; a guest takes `look` from a `cfg` too (a late joiner), apart from the picture's held-until-idle
  handling: a scene change moves nothing. The runner shows a `look` event with `view.setLook` and `sfx.setPlace`, and
  the authority saves it.
- `view.js`: `createView({ look })` derives the place from the scene (`place` is still accepted, for the harness
  pictures); `view.setLook(i)` swaps the deck's paint and glow map and the place (its scenery is made on the next
  draw and the last place's freed, as `setPlace` always did). No new passes: the board shader reads a glow texture
  (`uGlow`, a 1 x 1 black one when the scene does not glow) and a frame edge colour (`uEdgeGlow`); the bag shader a
  `uUVBag` vec4 (all zero outside Blacklight).
- Blacklight: `theme.js` PLACE_LIGHT.arcade is a dim violet key over a near-black room; `SCHEMES[2]` is a near-black
  deck with magenta, cyan and lime bands, a lime pinstripe, a cyan ring round the hole with a magenta halo, and a
  frame whose arrises glow violet (`board.js` `paintGlow`, `frameGlow`). `UV_BAG` maps each cloth colour in the shader
  to a fluorescent one (hue pushed to full saturation, brightness lifted, a dark pattern colour staying darker than
  a light one, so the stripe, check and star still read; the two players still differ by hue). `arcade.js`: the
  carpet's confetti, the laminate, plush and the foul line (a glowing cyan tape) fluoresce (`UV_FLOOR`, `UV_ROOM`).
  It is emissive terms in the existing shaders only: no new pass, one more texture fetch in the board shader.

**The scoreboard on two iPads.** The strip used to sit at the top of both screens, which is the seam edge. Now, on
two iPads, `play.js` sets `boardData.bottom = !solo` and `side = tallScreen() || !solo`: the slim `side` column of
the phone, in the bottom left corner of each iPad (the edge nearest the person at it, upright for them, nothing near
the seam; `hud.js` `.chh-board.side.bottom`). It was chosen over a bottom strip because the rack and the carried bag
use the middle of the thrower's iPad, and the ticket count is at the bottom right; the column is 66 px wide and
sits below where a held bag can be carried (the lowest carry point is about 290 px above the bottom edge). A ticket tag
in that corner pushes it up (`sideInset('bottom')`). The turn banner, calls, count and hint are placed at fractions
of the height (30% to 86%), not at the seam edge, so they stay. One device is unchanged.

**The board further from the seam.** `duoFrontFrac` 0.07 to 0.16. With the foul line fixed at 0.3 the whole picture
grew (the camera is fitted between the two pins) and the board's back edge left the far iPad, so `duoFoulFrac` went
0.3 to 0.22 as well: the picture keeps its size and moves about 100 px toward the far player, the board, its hole and
about 0.6 m of ground behind it fit on the far iPad, and the thrower has more room below the line. The picture at the
foul line is about 1% narrower (the half width at hand height is 0.413 m, was 0.42: under `holdMaxX`), so a held bag
is stopped by the screen's edge a hair before `holdMaxX`. The throw and the bot are unchanged. One device is unchanged.

**Tests.** `recroom-cornhole-duo-test.mjs` S1 to S20 (scenes in `cfg`, a guest's ask, the same scene on both, nothing
moves, a late guest, one device, `startLook`); `recroom-cornhole-test.mjs` section 10 (the scoreboard's place and the
board's distance, read from the source); `recroom-cornhole-rules-test.mjs`: the carry-clamp check takes the picture's
edge into account and the fast-flick stroke is longer (the foul line is nearer the seam).
Harness: `cornhole.html?mode=duo&layout=stack&look=0|1|2&go=1&switch=N&at=ms&who=guest`.

## As built: Cosmic, round of 2026-12-17

The third scene is now called **Cosmic** wherever a player reads it (`tuning.js` `LOOKS`, `theme.js` `PLACES` and `SCHEMES`, the
lobby's row). Its index (2), the place id `'arcade'`, the saved value and every code name (`UV_BAG`, `UV_FLOOR`) are unchanged.

**The tape line** (`arcade.js`, `tapeLine()` in the floor shader; the height field is `tapeH`). A used strip of gaffer tape 4.9 cm
wide: it runs crooked (a 1.5 degree tilt and a slow wave, about 1.5 cm off at the ends; the rule still reads `y = 0` at its middle),
the two edges are nibbled and worn with the odd nick, the ends are torn on a slant, a heel mark or two cross it, fine scuffs, flecks
of dirt in the weave (the weave shows up close and fades before it can shimmer), a dark rim where the edge picked up dust, a ring of
adhesive grime round it on the carpet, three creases (with a normal from the height field, so the light catches them), a shorter
cleaner patch laid over a tear at the left (its edge a little proud, a bite out of the strip beside it), and at the right end the strip
lifts and curls: a bright rolled edge, then the glue side (tan, carpet fibres stuck to it) and a shadow on the carpet. Under the UV
the clean cloth glows cyan-white and the patch greener; grime, rubber and the glue side do not, so the line is lit unevenly but still
reads from both ends of the table. The red foul flash still lights it. The confetti no longer glows through the tape.

**Cosmic bags.** `tuning.js` `COSMIC_STYLES` (six, the same slots as `BAG_STYLES`, so a saved or chosen slot still means a bag of its
own; `bagStyles(look)` returns the set of a scene, `COSMIC_LOOK` is 2): 0 Ringed planet (orange cloth, purple planet, yellow ring),
1 Spiral galaxy (cyan, blue disc, pale arms), 2 Comet (green, tail and head), 3 Star field (violet, sparkles), 4 Moon (hot pink,
cratered cream moon), 5 Neon grid (yellow, violet grid, bright nodes). Slots 0 and 1 are the seats' defaults: orange and cyan. Cloth
dyes are `theme.js` `CLOTH.uvOrange ... uvYellow` (`base`, `alt`, `acc`, `thread`); the designs are `bagmesh.js` `paintCosmic()`,
drawn before the duck weave, the slubs, the stitched seam and the shading go over them, so they are cloth. The bag shader's UV mapping
is unchanged. `view.js` paints the cosmic cloth array only when the scene is Cosmic (`makeCloth`, repainted when the scene crosses
between the cosmic set and the others), and `hud.js` `setLook(i)` (called by `play.js` at start and on a `look` event) makes the
chooser buttons, the scoreboard swatches and the results use the scene's names and cloth.

**A more believable Cosmic room.** What was wrong and what changed:
* Everything fluoresced at full strength everywhere, as if each dye were a light. Now dye only glows where the UV tube reaches it: the
  carpet confetti, the cabinet laminate and plush, the board's paint and the bags all scale with the key light's lit fraction `sh`
  (which already carries the pool of light round the board and the shadow map), so a bag's shadow on the deck and carpet is dark and
  the far room is dimmer. The board's paint glow is lower (0.9 to 0.7), the frame's arris glow 1.3 to 0.95, and the confetti 0.42 to 0.3.
* Colours too clean: the confetti is slightly desaturated (15 percent) and its dye has faded unevenly (low-frequency patches), with
  the worn paths as before; the bags carry far less yard dirt and what there is is dark violet.
* The foul line was a clean glowing bar: see above.
* The breeze fan was a full-size desk fan standing where the two-iPad picture cannot show it: it is now 62 percent size and stands
  at the shared breeze spot.
Left as it was: the cabinets, neon signs and their spill, the carpet's pattern, the prize counter. Not changed: lights with a source
(signs, screens, kick strips).

**Sound.** `sounds.js` `MASTER` = 0.63 (it was 0.9 at the bus input; 30 percent less), one factor for everything that plays,
effects, stings and ambience together, so their balance is unchanged. There are no spoken calls in cornhole (no speech synthesis).

**The breeze indicator.** `placekit.js` `WIND_SPOT = { x: -0.4, y: 1.9 }`: on the picture's left, just outside the board's left edge
(95 mm) and 0.15 m behind its back. The yard's pennant (`props.js`, 0.27 m, cloth 0.16 x 0.115), the beach flag (`beach.js`, 0.28 m)
and the arcade's fan (`arcade.js`, `FAN_S` 0.62) all stand there. Why there: the scoreboards sit at each player's own bottom-left
corner, which on the far iPad is the picture's top right (the old spot, x 0.42, was under the board there); the two-iPad picture
shows only about 0.2 m of floor beside the board and the board hides the ground right behind it, so the old y 2.02 put the pole's top
above the top edge (v = -127) and nothing was seen. Now, in picture px: two iPads u 97, v 25 to 228 of 2460 (the far iPad's top
left corner; a pennant blown right reaches u 213, one blown left runs off the frame's left edge by a few px at full strength); one
iPad u 233, v 117 to 239; a 375 x 812 phone u 82, v 166 to 238 (right of the 66 px scoreboard column; a leftward pennant can touch
the column). Checked by `tools/recroom-cornhole-cosmic-test.mjs` F1 to F8.

**The breeze default.** The shell always passes `o.wind` as a boolean, so nothing changes there. If `o.wind` is absent the runner now
means on in Backyard and Beach and off in Cosmic (the authority only; a guest takes the host's `cfg`). The dev harness passes nothing
when `&wind` is absent, so it follows this.

**Dev pages.** `dev/cornhole-art.html`: `&cosmic=1` (scene 2: its paint, bags and room), `&frame=tape&x=<m along the line>&dist=<m>&pitch=<deg>`
(the tape close up; `x=0.7 dist=0.45` the curled end, `x=-0.4 dist=0.8` the patch, `dist=1.9` the whole strip), `&frame=wind&wind=0.45`
(the breeze spot, flag or fan), `&scene=styles` (all six bags of the scene on the deck). `dev/cornhole.html?look=2` is the real runner in
Cosmic (the bag chooser shows the cosmic bags).

**Tests.** New: `tools/recroom-cornhole-cosmic-test.mjs` (names, the cosmic set and its hues, the spot in each camera's frame, the
sound master, the breeze default). `recroom-cornhole-duo-test.mjs` S1 now expects the name Cosmic.

## As built: the Far view (worker CF, 2026-12-17)

**What it is.** A second view, picked on the set-up screen and in the menu: `View: Near | Far` (Near was called Classic until 2026-12-21; index 0 and 1 are unchanged). Near is the default and is
unchanged (its pictures, numbers, tests and foul line). In Far the board stands 2.8 m past the foul line (Classic 0.55 m), and a
lower camera sees down the yard with real depth: on two iPads the board's front edge is about a third of the far iPad's width
(0.37 at 744x1133, 0.35 at 820x1180, 0.32 at 1024x1366) and narrows to the back; the foul line crosses the middle of the
thrower's iPad with the bags below it. On one iPad the board is about a fifth of the width in the upper third and the line is
0.82 down; tall phones blend to their own numbers as in Classic.

**Where it lives.** `tuning.js`: `TUNING.view` (0 Classic, 1 Far; not a slider, carried in the tuning so the host's `cfg` brings
it; `sanitizeTuning` loads anything else, and old saves without it, as 0), `VIEWS`, `VIEW_LABEL`, `FAR` (camera numbers for two
iPads, one iPad and tall screens, and the throw's), `isFar(t)`, `farShift(t)` (2.25 m in Far, 0 in Classic). `yardGeometry` moves
the board, the hole and the hole's height by the shift and returns `view` and `shift`. `camera.js` uses `FAR`'s numbers when
`isFar`. `throw.js` adds the shift to the range (so the same flick lands mid-board), 6 degrees of loft, and scales the sideways aim
by `FAR.aimScale`. `sim.js` scales the deck friction, the bounce and the breeze (`FAR.windScale`) in Far, and the line past which a
bag is frozen on the grass moves down with the board. `bot.js` scans for the band from the moved board and uses
`FAR_LEVEL_SPEC` (smaller errors for the three times longer throw).

**The scenes.** Everything that stands round the board moves down the yard by the shift (a `uOff` uniform in the props' vertex
shaders of `props.js`, `beach.js` and `arcade.js`, their lights in JS, and the ground's tide line, shore, surf, worn carpet and
trampled patch in the ground shaders); the foul line and the thrower's own marks stay at the line. The ground planes are made larger
in Far and the far plane goes to 400 m. New `backdrop.js` draws the far end, Far only: the backyard's cedar fence with posts and a cap
rail, a hedge along its foot, trees beyond and the dusk sky; the beach's sky with clouds over the sea to the horizon. The arcade needs
none (its own back wall closes the room).

**Two iPads.** The host decides. The view is in the `cfg` message (`style`: the view, as the shell's `cleanStyle` expects) and in its
tuning; the guest takes the host's. A guest who changes the view in its menu sends `{ t: 'style', style }` (no `seat`, so the bag
colour messages, which carry a seat, are not touched); the host's table emits `view` and play.js changes it. A change while
choosing bags just changes the picture; a change during a game starts a new game on both, as Bowling's lane change does. Either iPad
remembers the last view in `recRoom.cornhole.view.v1`. The lines each iPad shows (Far as the example; while the bags are being picked
the words " A new game starts." are left off):

| Who changes it | On the iPad that changed it | On the other iPad |
|---|---|---|
| The host (or one iPad) | "View: Far. A new game starts." (setStyle's return, shown by the shell) | "The other iPad changed the view. View: Far. A new game starts." |
| The guest | "The other iPad is asked to change the view." (setStyle's return), then "View: Far. A new game starts." when the host's set-up arrives | "The other iPad changed the view. View: Far. A new game starts." |

**Round two (2026-12-17).** The turn: in Far the picture does not swing round its middle (the low camera would show only sand,
sea or ceiling on the way); `view.js` holds it at the nearer resting angle and dips it through dark (`heldTurn`, `heldLane`), so
the old picture darkens and the new one is there as it lightens. Only what is drawn changes: the table's angle, `spinMs` and the
link are as before, and Classic's turn is untouched. The foul: the held bag stops at the line, and with the low camera the hand's
height crosses the line about 180 px above the painted line, so a slow carry is judged where the line is painted (`groundPast`
in `throw.js`, Far only); a flick still goes at the hand's line, as before. The Beach umbrella stands in Far at the back left,
leaning out (`UMB_FAR` in `beach.js`), so only the edge of its canopy shows at the far iPad's top left and it is nowhere near the
board or the flight; on one iPad it frames the top left corner. The sky: the horizon is about 11% below the far iPad's top edge,
and that strip is a pale haze over the sea; more sky needs a higher or steeper camera, which would shrink the board, so it is
left.

**Round three (2026-12-17): keep-outs.** In Far no bag rests where a thing is drawn. Each scene module exports `FAR_KEEP_OUT`
(boxes `[x0, x1, y0, y1, top]` round what stands there, before the Far shift): Backyard the cooler, the chair (to its seat), the
pennant's stick and the two light posts; Beach the cooler, the sandcastle, the bucket, the ball, the pennant, the umbrella's foot,
the gulls and the driftwood (the towel is flat, a bag may lie on it); Cosmic the cabinets and the wall as one block across the
room, the prize counter, the token machine, the cup, the fan and the stools. `keepout.js` `keepOutFor(look, geo)` moves them by the
shift (none in Classic). `sim.setKeepOut(list)` takes them; in the sim's environment pass a particle inside a box (grown by its
radius) goes out on top if it came from above, else out of the side it came in by, scrubbed by the grass's friction, with the
grass's small bounce; only + - * / and comparisons, boxes in a fixed order. The table sets them from the scene before every
throw, and a throw message carries the thrower's `look`, so both iPads use the same boxes even if the scene changes while the
message travels. Classic never sets any: its sim, numbers and pictures are unchanged.

The reachable resting area in Far, from the sim (throws from both hand edges and the middle, aim to the cap 0.7 either way,
range to the cap 3.2 + 2.25 m, with no breeze and the strongest either way): bags come to rest up to about 5.7 to 6.0 m past the
line (the board's back is at 4.0 m) and out to 3.0 m either side (where the sim freezes a bag on the grass). That covers every
thing beside and behind the board in all three scenes, so moving them out of reach would empty the picture: keep-outs it is.
The fence (9.3 m) and the sea are beyond reach. Checked by `recroom-cornhole-far-test.mjs` (in each scene 1188 hard, wide and
long throws, no particle of any bag rests inside a box; a long Cosmic bag stops at the cabinets the same on both tables). The
465-flick table in Far with each scene's keep-outs: Backyard and Beach hole 12.9%, board 51.8%, ground 35.3% (as without);
Cosmic hole 12.9%, board 52.7%, ground 34.4% (four long flicks drop back against the cabinets and lie touching the board's back).

**play.js API for the shell.** `styles` (`VIEWS`), `styleLabel` (`'View'`), `style` (the view in use), `setStyle(i)` (returns the
one plain line to show). `table.yardView` and `table.setYardView(v)` (the name avoids the table's own `view` screen size and the
bag `setStyle`).

**Numbers (Classic vs Far, measured).** The same 465 flicks (speeds 1.5 to 3.0, five slips, three curls) at 820x1180: Classic hole
12.3%, board 53.8%, ground 34.0%; Far hole 12.9%, board 51.8%, ground 35.3%. A 0.04 slip moves the landing 9.0% of the board's
width in Classic and 10.7% in Far. The strongest breeze moves a mid-board throw 9.3 cm in Classic and 8.6 cm in Far. The computer
in Far (empty board, 400 throws): easy 12.0% in the hole, medium 25.8%, hard 53.3%, inside Classic's bands.

**Dev and tests.** `dev/cornhole.html?...&style=1` runs Far. New `tools/recroom-cornhole-far-test.mjs` (the tuning and old saves,
the moved board, the picture at three sizes, one iPad and a phone, the flick sweep against Classic, the slip, the breeze, a long
throw on the grass, and two tables agreeing and changing the view from either side). `recroom-cornhole-bot-test.mjs --far` runs the
computer's rates in Far (slow, so a separate run).

## As built: the Cosmic board and the open far end (2026-12-24)

The owner: "cornhole: make the board space/galaxy/nebula themed. Remove the games behind the board (or at least move them back)". Backyard and Beach are untouched (10 of 12 comparison stills identical; two Beach Near stills differ by one pixel by one colour level, cause not found).

- **The board (`spacedeck.js`, `board.js`, `theme.js`):** the deck is fluorescent paint of a spiral galaxy whose dark heart is the hole, with nebula and stars, a cyan ring round the hole and lime and magenta edges; the sides and legs match. It is paint: it does not move. All six cosmic bags were checked lying on it; the deck was toned down for the purple Star field bag, which is still the weakest.
- **Behind the board (`arcade.js`, `sky.js`, `placekit.js`, `keepout.js`):** the carpet ends at a lit strip 11 cm behind the board. Beyond it the floor is glass over moving space (`sky.js`: nebula, a galaxy, stars, shooting stars; it uses `games/hoops/cosmic.js` `makeCosmicTextures`). The counter, stools, cup and fan are gone. Six dim cabinets stand far to the left and right. Chevrons of light in the glass, left of the board, show the breeze.
- **`COSMIC_MOTION`** is exported from `sky.js` (1 as shipped, 0 still, 2 double). Reduced motion is completely still.
- **Where a long bag stops:** on the glass, in view, the same on both iPads. `tools/recroom-cornhole-far-test.mjs` changed one check to match: past the board and short of the cabinets, where it said "stops at the cabinets". Cosmic test F1 passes but its label still says "arcade fan".
- The set-up picture `setup-art/scene-corn-cosmic.jpg` is retaken.

**Checked (2026-12-24):** the seven `recroom-cornhole-*` test files and the smoke test (lead and builder); Cosmic Near and Far and Backyard started through the real lobby in headless Chrome with no errors (lead). **Not proven:** 60 frames a second (a bag in flight measured 19.1 ms before and 21.7 ms after in Near, 17.4 and 16.2 in Far, on a very busy Mac). **Not checked:** an iPad, Safari.

**Known weak points:** Near on two iPads shows only a sliver of sky. A very long Near bag still leaves the picture, as in every scene. The carpet is still busy. Far on one iPad cuts the side cabinets off at the edges.

**The idle sky in the app (2026-12-24, lead).** In the Mac build of the app (WebKit, as on the iPads) the Cosmic scene at rest had 25 to 35% of frames late (over 20 ms) with the sky redrawn 30 times a second, against 2 to 7% in the build before this section's changes; Backyard has about 19% in both builds on the same loaded Mac. Leaving the sky's own drawing out changed nothing: a whole picture of this scene is what costs, and the late frames go with how often it is drawn. So `IDLE_FPS` in `arcade.js` is 15, and 30 (`STAR_FPS`) only while a shooting star flies (`sky.flying`). Measured after that: about 17% late. What in the scene's picture is heavier than before was not found. Not known on an iPad.

