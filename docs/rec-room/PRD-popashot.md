# Rec Room, game six: Pop-A-Shot (arcade basketball)

| | |
|---|---|
| **Status** | Agreed in a ten-question planning session on 2026-12-15. Nothing is built yet. Build after Cornhole. |
| **Owner** | Justin Nikolaus |
| **Repo** | `nikolausj1/two-ipad-air-hockey`, branch `rec-room`, new folder `public/recroom/games/hoops/` |
| **Reader** | The Claude session that builds it (see `HANDOFF-cornhole-popashot.md`), and Justin. Read `PRD.md`, `CONTRACT.md` and `PRD-alley-roll.md` section 9.3 first; this file only covers what is new. |

## 1. Summary

An arcade basketball machine, head to head. **This is the first Rec Room game
where both players play at the same time:** a 40-second clock, both shooting
as fast as they can, most points wins. Each player has four balls that roll
back down a ramp after every shot. Shots fly across the seam into the
player's own hoop on the other iPad.

Three things carry the game: **the race** (both players at once against a
loud clock), **a ball and rim that behave like the real thing** (rattle outs,
swishes, bank shots), and **a 1990s arcade cabinet** with LED digits.

## 2. Decisions made in the planning session

Justin picked each of these from a list where it was the recommended option,
unless marked.

| # | Topic | Decision |
|---|---|---|
| 1 | Shape | **Facing machines, same time.** Both shoot at once for the whole clock; your shots fly across the seam into your hoop on the other iPad. No turns, no table turn. (Layout detail in 2.1.) |
| 2 | Shot | **Flick up.** Grab a ball, flick toward the hoop: speed = how high and far, direction = left or right. Too hard rattles out or bangs off the backboard; too soft falls short. A real rim, not a forgiving one. |
| 3 | Round | **40 seconds, hot last 10.** Baskets are 2; in the last 10 seconds they are 3 and the cabinet lights go. |
| 4 | Balls | **Ball return, four balls.** Made and missed shots roll back down a ramp to you; you must grab the next ball. Wild misses come back slower. |
| 5 | View | **Shooter's view.** Backboard and rim drawn upright as you would see them standing at the machine; the ball shrinks as it arcs up and drops through the net. Like Bowling's look B. |
| 6 | Look | **1990s arcade.** Net cage, wood ramp, red and blue cabinet, big LED score digits and clock. |
| 7 | Ways to play | **All four:** two iPads, against the computer, solo high score, pass and play. |
| 8 | Name | **Pop-A-Shot** (Justin's choice, not the recommended generic name). Justin said he would get the trademark owner's OK and, when asked what to show, chose "Pop-A-Shot now". See 2.2. |
| 9 | Touches | **All four:** hot streak, buzzer and horn, rim and net, coin drop and ball gate (section 5.4). |
| 10 | Match | **One round, 10-second overtime.** One 40-second round, most points wins; a tie plays 10 seconds of overtime, repeated until someone leads. |

### 2.1 Layout: read this before drawing anything

The option Justin picked read: "Each iPad: your balls at your end, and the
other player's hoop near the seam, facing them. Your shots fly across the seam
into your hoop on their iPad." Taken literally across the full table width,
each player's shooting hand would sweep over the other player's hoop, and a
hoop drawn in perspective for one player sits in the middle of the other
player's shooting area.

Recommended fix, to confirm with Justin as a mockup before building on it:
**two machines side by side, head to toe.** Each machine takes half the table
width and runs the full length of both iPads. Yours: your ramp and balls at
your end of your iPad, your hoop and backboard on the far iPad. Theirs mirrors
it in the other half. Each iPad then shows your shooting area in one half and
the other player's hoop (upside down to you) in the other half; hands never
cover a hoop. Where along the far iPad the hoop sits (just past the seam, or
near the far end) is a mockup choice: hoop rim and backboard must never lie
across the seam; the ball crosses the seam in the air.

Make a mockup page in `dev/` with two or three layouts, as was done for
Bowling's perspective (`dev/bowling-perspective.html`), and let Justin pick.
Do not build the full game on a layout he has not seen.

### 2.2 The name

"Pop-A-Shot" is a company's trademark. Justin chose to show it from the start
and said he would get the company's OK. Keep the name in one file,
`games/hoops/name.js` (as Skee Ball's `games/alley/name.js`); file names,
folder and storage keys say `hoops`. Before any push to `main` (the live
site), ask Justin whether the OK came. Do not copy the company's logo artwork:
the marquee uses the room's own lettering.

## 3. Non-goals

- No turn-based mode for two iPads (pass and play is the only turn-based way).
- No moving hoop or bonus stages (Justin chose the simple 40-second round).
- No real brand artwork.

## 4. How a game goes

### 4.1 Two iPads

1. From the room's picker, either iPad picks Pop-A-Shot and starts on both.
2. Each player drops a coin (drag a coin to the slot). When a player's coin is
   in, their ball gate drops and four balls roll down to them. When both are
   in, a 3-2-1 countdown plays on both iPads and the buzzer starts the clock.
3. Both shoot at once for 40 seconds. Baskets are 2; in the last 10 seconds
   they are 3 and the lights go. Hot streak adds to that (5.4).
4. The clock beeps through the last 5 seconds; the horn ends it. A ball in the
   air when the horn sounds counts if it goes in (as in real arcade machines;
   builder may decide otherwise and say so).
5. Most points wins. A tie: 10 seconds of overtime, repeated until someone
   leads.
6. Match over: winner, tickets, Rematch / Change game.

### 4.2 Against the computer

One iPad. Your machine fills the screen; the computer's score (and, if it
fits, a small view of its machine) shows on the cabinet. Its levels are not
set by Justin: offer Easy / Medium / Hard by shot rate and accuracy, tuned so
Medium is a fair game for a first-time player.

### 4.3 Solo high score

One iPad, one 40-second round, best saved on the device.

### 4.4 Pass and play

One iPad: player one shoots a 40-second round, hand over, player two shoots.
Most points wins; a tie plays 10-second overtimes, one each, in the same order.

## 5. Requirements

### 5.1 The ball, rim and net (P0)

- A ball with height and spin, arcing under gravity. Size in proportion to a
  real mini ball (about 7 inches) and rim (about 9 inches).
- The rim is a real collider: front and back rim bounces, rattles around and
  in or out. A clean shot swishes. The backboard is a collider: bank shots
  count.
- The net ripples when a ball goes through.
- After every shot the ball drops into the cage and rolls down the ramp to
  the shooter. A missed shot that bounces wide takes longer to come back.

### 5.2 The shot (P0)

- Touch a ball at your end to pick it up, flick toward the hoop. Speed sets
  how high and far, direction sets left or right. Shared flick
  (`public/recroom/flick.js`).
- Rapid fire: the next ball can be grabbed the moment one is free.
- Tuning sliders: flick gain, gravity, rim bounce, backboard bounce, return
  speed.

### 5.3 Two iPads at once (P0)

- Both players act at the same time; `turns.js` does not fit. Skee Ball's
  stamped shots (PRD-alley-roll.md 9.3, CONTRACT-alley.md) are the closest
  precedent: each shot is stamped with a sim tick, and the other iPad runs a
  delayed copy of that machine so both agree.
- One shared clock, owned by the host, started at a tick both iPads know.
- Both iPads must end with the same scores. Prove it with a headless test,
  as Skee Ball did.
- A guest that reloads mid-round rejoins (resume, or the round is replayed:
  builder's call, say which).

### 5.4 Touches (P0, Justin chose all four)

1. **Hot streak.** Three baskets in a row lights your rim; while lit each
   basket is worth 1 more. A miss (a ball that comes back without scoring)
   puts it out.
2. **Buzzer and horn.** Buzzer at the start, horn at 0:00, the clock beeps
   through the last 5 seconds.
3. **Rim and net.** Rattle sounds, swish, net ripple, backboard thunk, bank
   shots.
4. **Coin drop and ball gate.** Drop a coin; the gate drops and the four balls
   roll down (like Skee Ball's start).

### 5.5 Tickets (P0)

Add `hoops` to `tickets/payout.js` in the same style as the other games, for
example `{ score, baskets, bestStreak, won }`; the rates are the builder's
proposal, unjudged by Justin. Follow CONTRACT.md sections 32 to 34 as they
stand when the build starts.

### 5.6 Shell (P0)

Picker card, how-to sheet, Change game, rejoin, `tix` message, hooked in
through `main.js`'s `RUNNERS`.

## 6. Look and feel

A 1990s arcade hoop machine. Each player's machine has its own colour (red
and blue): cabinet sides, ramp rails, LED digits. Net cage around the hoop,
wood or rubber ramp, a scuffed orange ball with real pebble texture and
seams, a backboard with a printed target square, and above it the LED score
and clock. It must sit well next to Skee Ball's arcade machine and differ
from the walnut bar. Build a style page in `dev/` and let Justin judge it.

## 7. How we will know it worked

- A first game scores somewhere near 20 to 40 points; a good player gets well
  past that.
- Rattle outs and swishes both happen and look right.
- Two tabs (and later two iPads) end with the same scores; the headless test
  passes.
- The rush: Justin says it feels like a race.
- No regression in the other games' tests.

## 8. Technical notes for the builder

Suggestions, not decisions.

```
public/recroom/games/hoops/
  name.js     NAME = 'Pop-A-Shot' (only file that spells it)
  sim.js      one machine: balls with height, rim, backboard, net, cage, ramp return
  rules.js    clock, points, hot last 10, streak, overtime, solo best
  sync.js     stamped shots, shared clock, delayed copy of the other machine
  bot.js
  view.js     shooter's view of your machine, the other machine upside down
  theme.js, sounds.js, tuning.js, play.js
tools/recroom-hoops-test.mjs
```

- Same sim discipline as the other games: fixed step, no DOM, no
  `Math.random`, no `Date`, no trig in the step.
- The shooter's view is a 3D projection (height matters far more than in
  Bowling). Bowling's `pin3d.js` and `bowling-perspective` show how the room
  draws 3D in Canvas 2D; there is no 3D library in the repo, and adding one is
  a decision to raise with Justin, not to make alone.
- Frame rate: two machines, eight balls in flight and a net on an iPad. Keep
  the net cheap.

## 9. Phasing

| Milestone | Contents | Done when |
|---|---|---|
| **M0. Layout mockups** | `dev/` page with two or three layouts (2.1). | Justin has picked one. If he has not answered yet, build M1 on one iPad only (layout-free) and wait. |
| **M1. One machine** | Styled machine on one iPad: shooter's view, flick, rim, backboard, net, ball return, clock, scoring, tuning sliders, style page. | Checked in the browser pane; screenshots ready. |
| **M2. Two iPads at once** | Agreed layout, stamped shots, shared clock, both scores agree, overtime, rejoin, headless test. | 5.3 passes in two tabs. |
| **M3. Touches, computer, tickets** | Hot streak, buzzer, coin and gate, sounds and audition page, computer, solo, pass and play, payouts. | 5.4 and 5.5 pass. |
| **M4. Release** | Picker card live, how-to, README. | Played on real iPads; the name's OK asked about (2.2). Pushed only with Justin's go-ahead. |

## 10. Open questions

| # | Question | Who | Blocking? |
|---|---|---|---|
| Q1 | Layout across the two iPads (2.1) | Justin picks from mockups | Blocks M2 |
| Q2 | Has the trademark owner OK'd "Pop-A-Shot"? | Justin | Blocks release only |
| Q3 | Computer levels | Builder proposes | No |
| Q4 | Payout rates | Builder proposes, Justin judges | No |
| Q5 | Real-time play over the link on real iPads (latency) | Justin on real iPads | Release only |
