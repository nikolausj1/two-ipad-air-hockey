# Rec Room, game five: Cornhole

| | |
|---|---|
| **Status** | Agreed in a ten-question planning session on 2026-12-15. Nothing is built yet. |
| **Owner** | Justin Nikolaus |
| **Repo** | `nikolausj1/two-ipad-air-hockey`, branch `rec-room`, new folder `public/recroom/games/cornhole/` |
| **Reader** | The Claude session that builds it (see `HANDOFF-cornhole-popashot.md`), and Justin. Read `PRD.md` and `CONTRACT.md` first (especially sections 18, 29, 30 and 32 onward); this file only covers what is new. |

## 1. Summary

Backyard cornhole across two iPads. Players sit at opposite ends; one board
sits on the far iPad, propped up and seen from the thrower's end. Each player
has four bags. Players alternate bags, and the table turns after every bag, as
in Shuffleboard. A bag in the hole is 3, a bag on the board is 1, and only the
difference counts each round. First to 21 wins.

Three things carry the game: **a bag that flies, lands and slides like a real
bag**, **a board you can read from the throwing end**, and **a warm backyard
evening**.

## 2. Decisions made in the planning session

Justin picked each of these from a list where it was the recommended option,
unless marked.

| # | Topic | Decision |
|---|---|---|
| 1 | Turns | **Alternate bags.** One bag each, the table turns after every bag (8 turns per round). Blocking and knocking bags off matter. |
| 2 | Throw | **Flick plus spin.** Flick speed = distance, flick direction = aim, the curve of the finger at release spins the bag flat. A spinning bag lands softer and slides straighter; a bag with no spin can flop, tumble and bounce. Same idea as Bowling's hook (`games/bowling/throw.js`). |
| 3 | View | **Thrower's view,** like Bowling's look B: the far iPad leans away so the board looks propped up toward you; the bag gets smaller as it flies and drops, and its shadow is on the grass. |
| 4 | Board size | **Big and friendly.** The board fills most of the far iPad and the hole is easy to see. Distances are squeezed but it still takes skill. |
| 5 | Scoring | **Cancel scoring, to 21.** Each round only the difference counts (you 7, them 4: you score 3). First to 21 or more at the end of a round wins. No bust rule. |
| 6 | Bag physics | **Full.** Bags land and slide, bump other bags, can push a bag into the hole, hang over the lip, slide off the back or sides, and drop straight in ("airmail"). |
| 7 | Look | **Backyard at dusk.** Painted wooden board on grass, string lights, a cooler nearby. Realistic, per Justin's standing note on Rec Room ("make sure the wood ... look[s] realistic"). |
| 8 | Ways to play | **All four:** two iPads, against the computer, pass and play, solo high score. |
| 9 | Touches | **All four offered:** pick your bags, calls, real sounds, foul line and wind (section 5.4). |
| 10 | Computer | **Three levels, human misses.** Easy / Medium / Hard; its misses are a random error on its flick (short, long, left, right), like Shuffleboard's bot. Hard lands about half its bags in the hole. No tactics (it does not aim to block or knock off). |

## 3. Non-goals

- No bust rule or "exactly 21" (Justin chose plain "21 or more").
- No tournament, doubles or four-player teams.
- No computer tactics (blocking, knocking off) in this version.
- No real company's bag or board logos.

## 4. How a game goes

### 4.1 Two iPads

1. From the room's picker, either iPad picks Cornhole, chooses options (wind
   on or off; default off) and starts on both (CONTRACT.md section 30).
2. Both players pick a bag colour and pattern; two players cannot have the
   same one.
3. The first thrower of the game is the player who opened the table (or a coin
   toss: builder's choice, say which). After that, real rules: whoever scored
   last round throws first; after a wash, the same player as last round.
4. The thrower's iPad shows the throwing end: grass, the foul line, and the
   thrower's remaining bags. The far iPad shows the board, leaning away.
5. The thrower picks up a bag and flicks. The bag flies over the seam, lands,
   slides and settles. The table turns (about one second, as in Shuffleboard)
   and the other player throws. Eight bags make a round.
6. At the end of the round the round score is counted and shown on both
   iPads, the calls play ("Wash", "Four-bagger!"), the score board updates,
   and the bags are cleared.
7. First to 21 or more at the end of a round wins. Cancel scoring means only
   one player scores in a round, so there is no tie.
8. Match over: winner, tickets (section 6), Rematch / Change game.

### 4.2 Against the computer

As 4.1 on one iPad (the whole board and throwing end fit one screen; see 8.4).
The table does not turn (Justin, 2026-12-06: "We only need to flip the table
when people are sitting on either side of the iPads.").

### 4.3 Pass and play

As 4.2 with two people. The table turns between bags, as Shuffleboard's pass
and play does.

### 4.4 Solo high score

One iPad, eight rounds of four bags, every point counts (no cancelling). The
best total is saved on the device.

## 5. Requirements

### 5.1 The board and the bag (P0)

- Board proportions as a real one: 24 by 48 inches, a 6-inch hole centred
  9 inches from the top, front edge about 4 inches off the ground and the back
  about 12 inches (the board is a slope). Painted top with visible wood grain,
  edges and legs.
- Bags about 6 by 6 inches, soft corners, cloth texture, sagging slightly
  where they rest. One kind of bag (no separate slick and sticky sides).
- A bag in flight has a height: it shrinks with height and its shadow moves
  on the ground or board.
- On landing a bag slides and slows with board friction, and it slides
  down the slope if it stops on a steep part with little friction (tune).
- A bag that reaches the hole drops in if most of it is over the hole. A bag
  can hang over the lip and be pushed in later by another bag.
- Bags collide with each other on the board: a later bag can push an earlier
  one forward, into the hole, or off the board.
- A bag that lands on the grass stays there for the round and counts 0.
  "Hanging off the board touching the ground" counts 0 (real rule).
- The board sits wholly on the far iPad; nothing that scores lies across the
  seam. Bags crossing the seam are in the air. A bag on the grass may rest
  across the seam (it counts 0 and is cleared at round end); both iPads draw
  their half.

### 5.2 The throw (P0)

- Shared flick (`public/recroom/flick.js`): release speed sets distance,
  direction sets aim. The finger's curve at release sets spin (see Bowling's
  hook). Spin makes the bag land flatter and softer and slide straighter; no
  spin lets it tumble and bounce more.
- Tuning sliders in the game's Tuning panel (as other games): flick gain,
  board friction, bag-on-bag friction, spin effect, slope pull.

### 5.3 Scoring and match (P0)

- In the hole 3, on the board 1, cancel scoring per round, first to 21 or
  more wins.
- Score shown on both iPads, readable by each player (the watcher sees an
  upright score, as in Darts' score strip).

### 5.4 Touches (P0, Justin chose all four)

1. **Pick your bags.** Colour and pattern before the game; no two players
   alike. Against the computer it picks a different one.
2. **Calls.** Big words on both iPads, each upright for its reader (as in
   Bowling, CONTRACT-bowling.md section 17): "Cornhole!" (bag in the hole),
   "Airmail!" (in the hole without touching the board), "Four-bagger!" (all
   four of one player's bags in the hole in a round), "Wash" (round cancels to
   0).
3. **Real sounds.** Bag thud on wood, a soft grass landing, the hollow drop
   through the hole, bag-on-bag scuff, evening crickets underneath. Synthesise
   them as the other games do, with an audition page in `dev/`. Recorded CC0
   sounds need Justin's own Freesound login, so offer candidates rather than
   download them.
4. **Foul line and wind.** A foul line on the thrower's iPad: a flick released
   beyond it is a foul and the bag is removed (counts 0). A breeze, shown by a
   flag or the string lights swaying, drifts bags a little in the air; a
   setup option, **off by default**.

### 5.5 Computer (P0)

Easy / Medium / Hard, set on the setup screen. It always aims for the hole (no
tactics) and adds a random release error scaled by level. Hard: about half its bags in the hole.
Deterministic from the game seed so both iPads would agree if it ever ran on
two.

### 5.6 Tickets (P0)

Add `cornhole` to `tickets/payout.js` in the same style as the other games,
for example `{ points, holes, airmails, fourBaggers, won }` paying 1 per point
scored, 2 per bag in the hole, 3 per airmail, 10 per four-bagger, 3 for the
win. The rates are the builder's proposal, unjudged by Justin; keep them in
`RATES`. Follow CONTRACT.md sections 32 to 34 as they stand when the build
starts (the fold-up stack, the tally, fanfold paper).

### 5.7 Shell (P0)

Picker card, setup options (computer level, wind), how-to sheet, Change game,
a guest that reloads mid-game rejoins (as other games), `tix` message. Hook in
through `main.js`'s `RUNNERS` like Bowling, Darts and Skee Ball.

## 6. Look and feel

Backyard at dusk. Short, slightly uneven grass with real colour variation; a
painted board (builder proposes two or three paint schemes, no brand logos)
with grain showing through worn paint; string lights overhead casting warm
spots; a cooler and a lawn chair at the edges; dusk sky colour in the light,
not in a sky (we look down at the ground). It must feel different from the
walnut bar, the arcade and the bowling alley. Build a style page in `dev/` and
let Justin judge it in M1.

## 7. How we will know it worked

- Someone who has played cornhole says the bag behaves right.
- After a few throws a player can land on the board most of the time and in
  the hole now and then; a good player chooses between a slider and an
  airmail.
- Pushing a bag into the hole and knocking one off both happen in normal play.
- Two tabs (and later two iPads) end every round with the same bags in the
  same places and the same score.
- No regression in the other games' tests.

## 8. Technical notes for the builder

Suggestions, not decisions. Check before relying on them.

### 8.1 Shape

```
public/recroom/games/cornhole/
  sim.js      bags with height, flight, board slope, hole, bag-bag contacts, grass
  rules.js    rounds, cancel scoring, who throws first, match, solo total
  bot.js      three levels
  throw.js    flick to launch (speed, direction, spin)
  view.js     yard, board, bags, flight, calls
  theme.js    palette, bag colours and patterns
  sounds.js
  tuning.js
  play.js     the runner main.js starts
tools/recroom-cornhole-test.mjs
```

### 8.2 The sim

Same discipline as Shuffleboard's: fixed step, no DOM, no `Math.random`, no
`Date`, no trig in the step, fixed order of operations, so two iPads fed the
same inputs stay identical. Bags can be circles for contacts with a drawn
rotation; a rounded-square collider is better if it is affordable. Lane frame
as CONTRACT.md section 1.

### 8.3 Turns

One bag per turn, so `turns.js` and `table.js` (CONTRACT.md section 18) fit
as they are; the shot message carries the flick (speed, direction, spin) and
the host stays the authority, as in Shuffleboard.

### 8.4 One iPad

The board and the throwing end must fit one screen. Check early that a flick
is comfortable at that size (Skee Ball and Bowling scale the flick for one
iPad; see `ONE_IPAD_FLICK` in `games/alley/play.js`).

## 9. Phasing

| Milestone | Contents | Done when |
|---|---|---|
| **M1. Board and bag** | One iPad: styled yard and board, thrower's view, flick with spin, flight, landing, sliding, bag contacts, hole, tuning sliders, style page. | Builder has checked it in the browser pane; screenshots ready for Justin. |
| **M2. Rules and two iPads** | Rounds, cancel scoring, match to 21, alternate bags with the table turn, both iPads agree, rejoin. | 5.3 passes in two tabs; the headless test passes. |
| **M3. Touches, computer, tickets** | Pick your bags, calls, sounds and audition page, foul line, wind, the computer, solo high score, pass and play, payouts. | 5.4 to 5.6 pass. |
| **M4. Release** | Picker card live, how-to, README section. | Played on real iPads. Pushed only with Justin's go-ahead. |

## 10. Open questions

| # | Question | Who | Blocking? |
|---|---|---|---|
| Q1 | Payout rates | Builder proposes, Justin judges | No |
| Q2 | Paint schemes for the board | Builder proposes in M1 | No |
| Q3 | Flick feel, spin, and how hard a cornhole is | Justin on real iPads | Release only |
| Q4 | Nothing in Rec Room has been played on real iPads yet. | Justin | Release only |
