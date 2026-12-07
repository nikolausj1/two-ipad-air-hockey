# Rec Room, game two: the alley roller (working title "Alley Roll")

| | |
|---|---|
| **Status** | Agreed in a planning session on 2026-12-07. Nothing is built yet. |
| **Owner** | Justin Nikolaus |
| **Repo** | `nikolausj1/two-ipad-air-hockey`, branch `rec-room`, new folder `public/recroom/games/alley/` |
| **Reader** | Justin, and the Claude session that builds it. Read `docs/rec-room/PRD.md` and `docs/rec-room/CONTRACT.md` first; this file only covers what is new. |
| **Reference photos** | Seven photos Justin supplied in the planning session (a black backglass with magenta segment digits, a yellow and red 1940s machine, wooden balls, a ring board behind rope netting, a walnut reproduction, a ball return chute, a "9 BALLS 10¢" instruction plate). They are not in the repo. Section 8 describes what to take from each. |

## 1. Summary

The second Rec Room game is a retro arcade alley roller: nine wooden balls,
rolled up a cork lane, off a ramp, into a board of rings worth 10 to 100. The
whole machine lies across the two iPads seen from above. The shooter's iPad is
the alley; the ramp sits at the seam, so the ball is in the air as it crosses
the bezel gap; the far iPad is the ring board and the lit score glass.

One player rolls all nine balls, the table turns, the other player rolls
theirs, and the higher score wins. One person with one iPad plays for a saved
high score.

Three things carry the game: **balls that look and move like real wooden
balls**, **a glowing segment score display**, and **the small rituals of an
old machine** (coin, lever, nine balls clattering down, a bell, a strip of
tickets).

## 2. Goals

1. **The ball feels real.** It rolls (the grain turns), hops off the ramp,
   lands with weight, rattles on a ring lip, and rolls back down the board into
   a hole. Nothing slides like a puck or snaps to a target.
2. **A player can aim.** After a few balls a player can choose between a safe
   30 or 40 and a risky 100 and land what they chose often enough to feel
   skill.
3. **You can roll as fast as you like.** The next ball is in hand the moment
   the last one leaves it.
4. **It looks like an old machine,** not like the shuffleboard table and not
   like Air Hockey.
5. **Both iPads always agree** on where every ball went and what the score is.
6. **Shuffleboard keeps working exactly as it does today.**

## 3. Non-goals

| Not doing | Why |
|---|---|
| Play the computer, and pass and play | Justin chose two ways to play for the first release: two iPads and solo high score. Do not build the other two, but do not block them either. |
| The 10 to 50 only board, or a board choice | One board: 10, 20, 30, 40, 50 and two 100 pockets. |
| Side spin, curve or a shot timer | Same reasoning as shuffleboard: the plain roll has to feel right first. |
| Tickets as a currency, prizes, online leaderboards | The ticket strip is theatre. Nothing needs a server. |
| A first unstyled prototype | Justin chose art and physics together (section 11). |
| The "Skee-Ball" name, script logo or any other maker's marks | See the Name row in section 4. |
| Image files or web fonts | Everything is drawn in code, as in the rest of Rec Room (CONTRACT section 19). |

## 4. Decisions made in the planning session

Treat these as fixed. Do not re-ask them.

| Area | Decision | Notes |
|---|---|---|
| Name | **Ships as "Alley Roll" until Bay Tek agrees in writing to "Skee Ball".** | Justin asked for "Skee Ball" and said he will contact Bay Tek, who own that registered trademark. Until he has their answer, the picker, the marquee and the page text say Alley Roll, and the marquee uses original lettering, not the Skee-Ball script. The name must live in one place (section 9.5) so the change is one edit plus new marquee lettering. The folder and ids stay `alley` either way. |
| Layout | One machine across both iPads, seen from above. Players face each other. The table turns between players, as in shuffleboard. | Shooter's iPad: alley, ball return, coin slot, lever. Seam: the ramp. Far iPad: ring board and score glass. |
| Turn order | Each player rolls **all nine balls**, then the table turns once. | One turn of the table per game, not one per ball. |
| Board | 10, 20, 30, 40, 50 up the centre and a 100 pocket in each top corner. | Top score 900. |
| Look | A blend of the reference photos: yellow enamel rails, red cork lane, cream rings with black numerals, rope netting, black score glass with glowing magenta segment digits. | Section 8. |
| Score display | Glowing segment digits as in the first photo: three digits for SCORE, one for BALLS PLAYED, standard seven-stroke digit shapes. | Justin said "9 segment"; asked which, he picked this. |
| Ways to play | **Two iPads** and **Solo high score** (one iPad, best score saved on the device). | |
| Ball flow | **Rapid fire.** The next ball can be rolled while earlier balls are still moving. Balls can hit each other. | |
| Winner | One game, higher total wins, then Play again. A tie is settled by one extra ball each, repeated until someone leads. | |
| Retro touches | All four: coin drop to start, lever releases the nine balls, WINNER lamp and bell, ticket strip at the end. | Section 7.4. |
| Build order | Art and physics together. The first thing Justin sees is the styled machine. | Section 11. |
| Input | The shared Rec Room flick. | Settled on 2026-12-05 for every game. |

## 5. Who it is for

- **Two players at opposite ends of two paired iPads.** One rolls, the other
  watches the balls land on the board in front of them.
- **One player with one iPad** chasing their own best score.

## 6. How a game goes

### 6.1 Two iPads

1. The host picks the game on the picker and pairs as today.
2. The first roller is picked at random. In a rematch the other player goes
   first.
3. **Coin.** The roller drops a dime in the slot on their rail. ALLEY OPEN
   lights on the score glass.
4. **Lever.** The roller pulls the lever down and holds it. Nine balls clatter
   one by one into the return chute beside the lane. The lever lets go when all
   nine show.
5. **Nine balls.** The roller flicks ball after ball up the lane. SCORE counts
   up as each ball drops in a hole. BALLS PLAYED counts 1 to 9.
6. When the ninth ball has dropped, the score holds for a beat, then **the
   table turns** and the second player does steps 3 to 5. The first player's
   score stays lit in a smaller "to beat" window.
7. **Result.** WINNER lights for the higher score, the bell rings, each
   player's ticket strip prints on their own iPad, and a card offers Play
   again, change game, or leave.
8. **Tie.** One more ball each, in the same order, until the scores differ.

### 6.2 Solo high score

One iPad shows the whole machine as a strip, as shuffleboard's one-iPad view
does. Coin, lever, nine balls. The score glass shows HIGH SCORE beside SCORE.
A new best lights WINNER and rings the bell. The best score is saved on the
device. The table never turns.

## 7. Requirements

### 7.1 The machine and the ball (P0)

| # | Requirement | Acceptance |
|---|---|---|
| A1 | **Parts, in lane order from the shooter:** approach and near foul line, cork lane between two rails, ramp, a gap in the air over the seam, ring board, back net and score glass. | On two iPads the ramp's lip is on the shooter's screen and the ring board starts on the far screen. Nothing a ball can rest on falls inside the bezel gap. |
| A2 | **The ball rolls.** It keeps most of its speed along the lane (rolling resistance, not sliding friction) and its wood grain turns at the rate it travels. | A slow ball and a fast ball visibly turn at different rates. A ball rolled gently reaches the ramp. |
| A3 | **Rails.** A ball bounces off the side rails, losing a little speed. | A bank shot off a rail is possible and repeatable. |
| A4 | **The ramp and the hop.** The ramp turns forward speed into a launch. In the air the ball follows gravity. Height is real in the sim and shown from above by the ball growing, its shadow separating and softening, and the highlight shifting. | Faster roll, longer and higher hop. The ball crosses the seam in the air without a visible jump or pause once the seam is calibrated. |
| A5 | **Too slow.** A ball that does not clear the ramp rolls back down the lane to the shooter and returns to the chute. | It is not counted as played and scores nothing. |
| A6 | **Landing.** A ball can drop clean into a hole, land on the board and bounce, or strike a ring lip. Where it strikes the lip decides whether it tips in or kicks out. | From the same roll the same thing happens every time. Small changes in the roll give believably different results on a lip. |
| A7 | **The board slopes back toward the shooter.** A ball on the board rolls downhill, is caught by the ring walls and ends in the hole of the ring it is inside. Outside every inner ring it ends in the 10. | Every ball that clears the ramp scores at least 10. No ball ever comes to rest on the board. If a ball is still alive ten seconds after landing it is awarded the ring it is in and removed (a safety net that should never show). |
| A8 | **Too hard.** A ball that overshoots hits the back net, drops and rolls down the board like any other. | The net visibly gives. |
| A9 | **The 100 pockets** are small, high in the corners, with a narrow way in. | A miss usually ends in the 10. A practised player lands one roughly one try in four (a tuning target, not a rule). |
| A10 | **Ball to ball.** Balls collide with each other on the lane, in the air and on the board. | Two balls rolled together can knock each other into different holes. |
| A11 | **Ball return.** A ball that drops in a hole is heard rolling away under the board. Unrolled balls wait in the chute on the right rail; the count in the chute always equals nine minus BALLS PLAYED. | |
| A12 | **Tuning in one place.** Ball size, rolling resistance, rail bounce, ramp angle, gravity, board slope, lip bounce, hole sizes and flick gain are per-game tuning values with sliders in the existing Tuning panel. | Changing a slider changes the next ball. Values copy out as text, as today. |

### 7.2 Rolling and scoring (P0)

| # | Requirement | Acceptance |
|---|---|---|
| R1 | **Flick.** Touch the approach and the next ball comes to the finger; move it across the lane to aim; flick forward to roll. The existing rules hold: the near foul line ends the hold, and a release that is too weak is not a roll. | The ball leaves the finger with no visible pause. |
| R2 | **Rapid fire.** As soon as a ball is released the next one can be picked up. There is no wait for earlier balls. | A player can have several balls moving at once. |
| R3 | **Score.** Each ball adds its hole's value when it drops through. SCORE counts up to the new total in tens, with a tick per step. BALLS PLAYED goes up when the ball is released past the foul line. | The total equals the sum of the nine holes. |
| R4 | **End of a player's game.** It ends when nine balls have been played and all nine have dropped. | Input stops at the ninth release. |
| R5 | **Result and tie-break** as in 6.1 steps 7 and 8. | Both iPads show the same winner. |
| R6 | **High score** (solo). Saved on the device under a Rec Room storage key, shown on the score glass, and kept across sessions. | A reload keeps it. A menu item clears it after a confirm. |

### 7.3 Two iPads (P0)

| # | Requirement | Acceptance |
|---|---|---|
| T1 | **In step with several balls moving.** Both iPads run the same deterministic sim and end with every ball in the same hole. | In a hundred-game headless run with random rapid-fire timing and simulated delay, the two sims never disagree on a hole or a total. |
| T2 | **The roller's own iPad never waits** for the network. | Release to motion has no visible pause for host or guest. |
| T3 | **The watcher** sees each ball land on the board on their iPad, and has a small readout, the right way up for them, of both scores and the ball number. | The score glass itself reads for the roller. |
| T4 | **One table turn per game**, after the first player's ninth ball drops, using the existing spin. | |
| T5 | **Reconnect.** A guest that drops or reloads rejoins with scores, balls played and whose game it is intact. Balls that were moving are resolved by the host. | |
| T6 | **Host options.** None for the first release. The setup screen for this game has no "First to" choice. | |

### 7.4 Arcade touches (P0, Justin chose all four)

| # | Requirement | Acceptance |
|---|---|---|
| C1 | **Coin.** A dime sits by the slot on the roller's rail. Tap or drag it in; it drops with a clink and ALLEY OPEN lights. | Takes under two seconds. |
| C2 | **Lever.** Pull down and hold; nine balls come down the chute one at a time with a wooden clatter; release when nine show. Letting go early stops the balls where they are and the lever can be pulled again. | The wording on the rail plate is our own (for example "Pull lever. Hold until nine balls show."). |
| C3 | **Lamps and bell.** The score glass has ALLEY OPEN and WINNER lamps. A bell rings for a 100, for the winner, and for a new high score. | Lamps look lit from behind, not drawn flat. |
| C4 | **Ticket strip.** At the end a perforated strip prints out of the cabinet on each iPad, one ticket per so many points (a tuning value, start at one per 30). | Cosmetic. The count is shown. Nothing is stored or spent. |
| C5 | **Sound,** synthesised with Web Audio, no files: ball rumble on cork (one voice per rolling ball), the ramp thump, a clack on a ring lip, the drop into a hole and the roll away underneath, the net, the score tick, the bell, coin, lever ratchet, balls clattering down, the ticket printer. | Obeys the existing Sound toggle. Does not reuse shuffleboard's sounds. |

### 7.5 P1

- **Quick start**: a setting that skips coin and lever after the first game
  on a table.
- **How to play** sheet with a picture of the two iPads and where each player
  sits.
- A faint guide for a first-time player showing one flick.
- The picker card's line art redrawn to match the finished machine.

### 7.6 Shell changes this game forces (P0)

Checked on 2026-12-07: the shell is wired to shuffleboard by name.
`main.js`, `table.js` and `hud.js` import from `games/shuffleboard/`
directly, `lobby.js` always passes `game: 'shuffleboard'`, `tuning.js` holds
shuffleboard's geometry, and `turns.js` hands the turn over after every
shot. So:

| # | Requirement | Acceptance |
|---|---|---|
| H1 | The shell starts a game by id. Each game folder supplies its sim, rules, view, theme, HUD content, sounds, tuning and its list of ways to play. | Adding the alley game changes no line of shuffleboard's rules, sim or bot. |
| H2 | The picker card is selectable, and the "How do you want to play?" buttons follow the chosen game (shuffleboard: two iPads, pass and play, computer; alley: two iPads, solo high score). | Darts and Bowling stay "coming soon". |
| H3 | A game can keep the same player shooting for many shots and allow a shot while earlier ones are moving. | Shuffleboard's alternate-shot flow is unchanged. |
| H4 | **Shuffleboard is unchanged in play.** | `tools/recroom-smoke.mjs`, `recroom-lane-test.mjs`, `recroom-table-test.mjs` and `recroom-bot-test.mjs` pass untouched, apart from import paths if files move. A match on two tabs plays as before. |
| H5 | Air Hockey files are still not edited. | |

## 8. Look and feel

Seen from above, under one warm lamp. Take these from the photos:

| Part | Look | From |
|---|---|---|
| Rails | Yellow enamel, slightly chipped at the edges, with a riveted aluminium strip and a red instruction plate | Photos 2, 6, 7 |
| Lane | Red cork, worn darker down the middle where balls run | Photos 2, 6 |
| Ball return | An open slot in the right rail with the waiting balls queued in it, a steel cover at the near end | Photo 6 |
| Balls | Polished hardwood with strong, different grain on every ball, a soft highlight and a contact shadow. Nine balls, nine grains. | Photo 3 |
| Ring board | Cream rings with black numerals on the lip, dark holes with depth, a pale green-grey board | Photos 1, 4 |
| Net | Hemp rope netting over the board edges and the back | Photos 1, 4 |
| Score glass | Black glass, cream and gold lettering, round lamps, magenta segment digits with the unlit segments faintly visible and a soft bloom | Photo 1 |
| Marquee | The game's name in **original** retro lettering | None: do not copy the script in the photos |

Rules:

- The static machine is baked once to an offscreen canvas and blitted, as the
  shuffleboard table is. Sixty frames a second on an iPad with nine balls
  moving.
- A ball's grain must turn with its motion and its highlight must stay under
  the lamp. A flat disc that slides fails goal 1.
- Text on the machine that players must read (the score, the ball count,
  ring values) is readable at arm's length from the roller's seat.
- The Rec Room lobby, menus and dialogs keep the Walnut Bar style. Only the
  table changes.
- Starting palette, to be adjusted by eye: rail yellow `#e2b21f`, cork red
  `#9a2a1f`, ring cream `#efe6cf`, numeral black `#17130f`, board
  `#b9c2b0`, rope `#b89a6a`, glass `#0c0b0d`, segment magenta `#ff2e9a`,
  aluminium `#b8bcc0`.

## 9. Technical notes for the builder

Suggestions and facts as of 2026-12-07. Check before relying on them.

### 9.1 Shape

```
public/recroom/games/alley/
  sim.js      balls with height, lane, rails, ramp, flight, board, rings, holes
  rules.js    hole values, nine-ball game, two-player match, tie-break, high score
  view.js     the machine, balls, score glass, coin, lever, tickets
  theme.js    palette, NAME
  tuning.js   this game's tuning keys and geometry
tools/recroom-alley-test.mjs
```

### 9.2 The sim

- Same discipline as shuffleboard's: fixed step, no DOM, no `Math.random`, no
  `Date`, no trig, a fixed order of operations, so two iPads fed the same
  inputs stay identical. It adds a height `z` and vertical speed per ball.
- Lane frame as in CONTRACT section 1: the roller is at `y = L`, forward is
  `-y`. The ramp ends just short of `y = H + G`; the board is inside
  `y ∈ [0, H]`.
- Model the board as a slope (a constant pull toward `+y`) with ring walls as
  circle and arc colliders and holes as circles a ball falls through when its
  centre is inside and it is low enough. The 10 ring's wall is the outer
  catch-all.
- Starting sizes, to be tuned: a real ball is about 3 inches across on a lane
  about 16 inches wide, so try a ball radius near 0.05 W with the lane near
  0.6 W, leaving room for two rails and the chute.

### 9.3 Rapid fire across two iPads

One workable approach: the roller's device stamps each shot with the sim tick
at which the ball enters. The watching device runs its sim a fixed number of
ticks behind (more than the round trip) and adds each ball at its stamped
tick, so both sims see identical inputs at identical ticks. The host stays
the authority: it sends a full state when the table is quiet (after the ninth
ball, and on rejoin), and a watching host runs the same delayed sim. The
headless test in T1 is what proves this.

### 9.4 Solo view

The one-iPad view fits the whole lane (`2H + G` long) on one screen, so the
lane is a strip roughly 400 px wide on an 820 x 1180 iPad. Check early that a
flick is comfortable at that size. If not, options are a shorter virtual lane
for solo or a view that follows the ball. Raise it with Justin; do not decide
alone.

### 9.5 The name in one place

`theme.js` exports `NAME` (now `'Alley Roll'`). The picker card, page text,
how-to sheet and HUD read it. The marquee lettering is one function in
`view.js`. No other file spells the name.

## 10. How we will know it worked

Judged by hand, as with the rest of Rec Room.

- **Feel:** someone who has played the real thing says the ball behaves
  right, unprompted.
- **Skill:** after five practice balls a player lands 30 or better at least
  half the time. A first game scores somewhere near 150 to 250.
- **Risk:** players are seen choosing between the centre rings and the 100s.
- **Agreement:** T1's headless run passes, and a game on two real iPads ends
  with the same score on both.
- **Seam:** the hop over the bezel gap does not look like a jump.
- **No regressions:** H4 passes.

## 11. Phasing

| Milestone | Contents | Done when |
|---|---|---|
| **M1. The machine** | The shell starts a game by id (7.6). The styled machine on one iPad: lane, rails, ramp, board, rings, net, wooden balls, score glass with working digits, flick, rapid fire, full ball physics, scoring, tuning sliders. No coin, lever, tickets or sound yet. | Justin has rolled balls and signed off on look and feel, or given notes that were applied. |
| **M2. Two iPads** | The machine across the seam, stamped shots, nine balls each, the table turn, winner, tie-break, the watcher's readout, reconnect. | 7.2 and 7.3 pass on two tabs and T1's headless run passes. |
| **M3. Arcade touches and sound** | Coin, lever, lamps, bell, ticket strip, all sounds, saved high score. | 7.4 and R6 pass. |
| **M4. Release** | Picker card live, how-to sheet, README section, the `/games` card text on justinnikolaus.com updated. | Played end to end on real iPads. Pushed only with Justin's go-ahead. |

## 12. Open questions

| # | Question | Who | Blocking? |
|---|---|---|---|
| Q1 | Does Bay Tek agree to the name "Skee Ball"? | Justin is contacting them | No. Ships as Alley Roll until then. |
| Q2 | Is the solo strip big enough to flick on one iPad (9.4)? | Builder, then Justin, in M1 | No |
| Q3 | Exact sizes, ramp, slope, lip bounce and how hard a 100 is | Builder with Justin, in M1 | No |
| Q4 | Where the second player's "to beat" score sits on the score glass | Builder proposes in M1 | No |
| Q5 | Tickets per point | Tuning value, M3 | No |
| Q6 | Do Play the computer and pass and play come later? | Justin | No |
| Q7 | None of this has been on real iPads, and neither has shuffleboard's flick. | Justin | Blocks M4 only |

## 13. Working agreements

Unchanged from `PRD.md` section 14: contract first, cheaper workers on
disjoint files, the lead reviews and integrates, ask before each commit and
before any push to `main`, static hosting only, and say plainly what was
checked in a browser and what still needs real iPads.
