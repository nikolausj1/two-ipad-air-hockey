# Rec Room: product requirements

| | |
|---|---|
| **Status** | Agreed in a planning session on 2026-12-05. Nothing is built yet. |
| **Owner** | Justin Nikolaus |
| **Repo** | `nikolausj1/two-ipad-air-hockey` (this repo), new folder `public/recroom/` |
| **Reader** | Justin, and the Claude session that builds it. This file is meant to be enough on its own. |

## 1. Summary

Rec Room is a second two-iPad product that sits beside Air Hockey. It is a
collection of turn-based table games (shuffleboard, darts, bowling and an
alley-roll game) played on two iPads laid top edge to top edge, with one player
at each end. The two screens form one long lane. A player flicks from their own
iPad toward the far one, and when the turn changes **the whole table spins 180
degrees** so the next player faces the same scoring end from their own seat.

The first release contains the Rec Room shell and one finished game, table
shuffleboard. The other three games appear on the picker as "coming soon".

## 2. Problem and opportunity

Air Hockey proved that two iPads pushed together make a convincing shared
table, and that pairing them from a static web page works with no computer in
the loop. It is one real-time game. Most table and bar games are turn-based
and are played toward a target, which Air Hockey's engine and layout do not
cover.

The usual way to put these games on a tablet has both players on the same side
of one screen, passing it back and forth. Rec Room keeps the two players facing
each other across the table, as they would sit in real life, and turns the
board to whoever is shooting.

The pairing, seam calibration and transport work is already paid for. A second
product reuses it and makes the two-iPad setup worth getting out more often.

## 3. Goals

1. **Two people at opposite ends can play a full game of shuffleboard on two
   paired iPads** without either of them reaching across or moving seats.
2. **The flick feels like sliding a real puck.** The puck leaves the finger with
   no visible pause, and a player can land a chosen scoring zone on purpose
   after a few practice shots.
3. **The table spin reads as one table turning**, across both screens and the
   bezel gap, and nobody is confused about whose turn it is.
4. **A second game can be added without touching pairing, calibration, the turn
   system or the scoreboard.** The shell owns those; a game supplies rules, a
   target and a bot.
5. **Rec Room looks and sounds like a different place from Air Hockey**: a warm
   games room, not a neon rink.
6. **Air Hockey keeps working exactly as it does today.**

## 4. Non-goals

| Not doing | Why |
|---|---|
| Editing any Air Hockey file | It is live and working. Rec Room reuses files in place and copies what it needs. Merging the two shells is a possible later project. |
| Building darts, bowling or the alley-roll game in this release | Each needs its own design pass. The flick and the spin must be proven on real iPads first. |
| More than two players, or teams | Keeps the turn system and the layout simple. |
| Mixed device sizes, phones, or more than two screens | Air Hockey assumes two same-size iPads; Rec Room keeps that assumption. |
| Accounts, online matchmaking, saved win records | Two people in one room. Nothing needs a server. |
| Puck spin or curl, or a shot timer | The plain flick has to feel right before anything is layered on it. |
| A native app | The no-install static page is the point. |

## 5. Decisions already made

These were settled in the planning session. Treat them as fixed; do not reopen
them without a reason found during the build.

| Area | Decision | Reasoning |
|---|---|---|
| Name | **Rec Room** | Justin's choice. He was told it is also the name of a known social game platform and kept it. The site is personal and unlisted. |
| Look | Felt, chalk scoreboard, brass, wood | Must feel different from Air Hockey's neon rink. Exact style is picked from a review page (section 9). |
| Packaging | One collection app with a game picker; one card on `justinnikolaus.com/games` | Pairing and seam calibration are the costly steps. Do them once, then switch games freely. The games share lane, spin, flick, turn order and scoreboard. |
| Physical layout | iPads portrait, top edge to top edge, one player at each end | Same as Air Hockey, so the existing "one world, two windows" model applies. |
| Playfield | One lane across both screens. The shooter's iPad is the approach; the far iPad is the scoring end. | Works the same way for all four games. |
| Turn change | The whole table spins 180 degrees, with everything resting on it, on every turn change | Both players shoot at the same end, so pucks can knock each other off. Without the spin the two players would aim at opposite ends and never interact. |
| First game | Table (bar) shuffleboard | Closest to the sliding-puck physics that already exist, and the real game is played from the ends of a long table. |
| Rules | Four pucks each, alternate shots, zones 1 / 2 / 3, hanger 4, only the player with the deepest puck scores, first to 15 | The familiar bar rules; they reward knock-offs. |
| Throw | Real flick: finger speed and direction at release are the shot | The reason to play on a flat iPad. Intended as the shared input for later games. |
| One iPad | Pass and play, plus a bot | Lets one person, or two people with one iPad, play. Pass and play is also how every game gets tested. |
| First release | Shuffleboard playable; darts, bowling and alley roll shown as "coming soon" | Exercises the shell as a collection without waiting for four games. |
| Hosting | `public/recroom/` in this repo, deployed by the existing Pages workflow; `justinnikolaus.com/recroom` redirects to it | One push ships it. Matches how `/airhockey` works today. |
| Shared code | Rec Room imports `../transport.js` and `../vendor/*` in place and has its own lobby, calibration and turn system | Nothing live can break. Some lobby logic will exist twice, which is accepted. |
| Order of work | A rough flick-and-spin prototype first, tested by Justin on real iPads, with a style review page built alongside | Flick and spin cannot be judged in a desktop browser, and every game depends on them. |
| Branch | A new `rec-room` branch off `main` | `ramps-mode` held an unmerged Air Hockey commit on 2026-12-05. Rec Room must be able to ship without it. |
| Prototype delivery | The M1 prototype is merged to `main` and published at the `/recroom/` address, unlinked from `/games` and carrying a `noindex` tag | It has to be tried on real iPads the way it will really be used, with no computer involved. The push still needs Justin's go-ahead at the time. |
| Art assets | Whether image files are used for wood and felt is decided at the style review | Justin wants to see both before choosing. |
| Darts throw model | Deferred to its own planning session | Justin chose to settle only shuffleboard now. |

## 6. Who it is for

- **Two players, one at each end of the table**, family or friends, any age
  that can flick a puck. No instructions should be needed beyond a short
  "how to play" sheet.
- **The host**: whoever opens a table. They pick the game and options, line up
  the seam, and can change game after a match.
- **A solo player** with one iPad who plays the bot.
- **Two players with one iPad** who pass turns while the iPad sits between them.

## 7. User stories

**Pairing and setup**

- As a host, I want to open Rec Room, host a table and have the other iPad join
  by tapping one card, scanning a QR code or typing four letters, so that
  pairing takes seconds.
- As a host, I want to line up the seam once and have it remembered, so that
  the lane looks continuous across the two bezels.
- As a host, I want to pick the game from a picker and change it after a match
  without re-pairing, so that we can try another game without starting over.
- As a guest, I want to see which game the host picked and what the options
  are before play starts, so that I know what I am playing.

**Playing shuffleboard**

- As a shooter, I want to place my puck anywhere along my end, push it forward
  and let go, so that my own hand decides the speed and line.
- As a shooter, I want the puck to leave my finger immediately, so that the
  shot feels like mine and not like a delayed animation.
- As the waiting player, I want to watch the other player's puck slide across
  the seam toward my end and hit the pucks there, so that I am part of every
  shot.
- As either player, I want the table to turn to me when it is my turn, with the
  pucks staying exactly where they came to rest, so that I always shoot from my
  own seat at the same target.
- As either player, I want to see whose turn it is, how many pucks each of us
  has left, and the score, the right way up from my seat.
- As either player, I want the round scored automatically and shown clearly
  (which pucks counted and why), so that we do not argue about the rules.

**One iPad**

- As a solo player, I want to play a bot at a level I choose.
- As two players with one iPad, I want the whole lane on one screen, turning to
  face each of us in turn.

**When things go wrong**

- As a player whose iPad drops off Wi-Fi or reloads, I want it to rejoin the
  same table with the score and the pucks intact.
- As a player whose flick was too weak to count, I want the puck back in my
  hand and not a wasted turn.
- As a player who opens the picker, I want games that are not built yet to be
  clearly marked and not tappable.

## 8. Requirements

### 8.1 Shell (shared by every game)

**P0**

| # | Requirement | Acceptance |
|---|---|---|
| S1 | **Entry and picker.** Rec Room opens to its own lobby with a game picker. | Shuffleboard is selectable. Darts, Bowling and Alley Roll show as "coming soon" and cannot be started. |
| S2 | **Three ways to play:** two iPads, pass and play, solo against a bot. | Each can be chosen from the lobby and reaches a playable game. |
| S3 | **Pairing** through the existing transport: host a table, join by nearby card, QR code or four-letter code. | Works from the hosted static page with no computer involved. Rec Room uses its own transport `appId`, so its tables never show up in Air Hockey's nearby list and Air Hockey's never show in Rec Room's. |
| S4 | **Seam calibration** by the host before the first match on a table, remembered on the device. | A shape drawn across both screens lines up after adjusting the gap. The value persists across sessions. Rec Room stores settings under its own key. |
| S5 | **Lane model.** One continuous lane across both screens with the bezel gap accounted for, drawn the right way up for each player. | An object sliding from one iPad to the other keeps a straight line and constant speed across the seam. |
| S6 | **Table spin.** On each turn change the lane and everything on it rotate 180 degrees about the centre of the table, as one animation on both screens. | Every resting object ends exactly 180 degrees from where it started. Both iPads start and finish the spin together. Input is ignored during the spin. The spin takes about one second and can be tuned. |
| S7 | **Turn system.** The shell knows whose turn it is, blocks input from the other player, and hands over when the game says the shot has settled. | Only the current shooter can move a puck. Turn ownership is shown on both screens. |
| S8 | **Flick input**, available to every game. | See 8.2 F1 to F5. |
| S9 | **Scoreboard and HUD** oriented to each player's seat, in the Rec Room style. | Each player reads their own screen without turning their head. Score, turn and pucks remaining are visible at all times during play. |
| S10 | **Host authority and reconnect.** The host iPad owns the game state. A guest that drops or reloads rejoins the same table. | After a guest reload mid-round, the score, the turn and every puck position are restored. |
| S11 | **Pause menu:** table code, resume, restart, sound, quit. | Reachable by both players during play. |
| S12 | **After a match:** rematch, or change game and options, without re-pairing. | The table code and connection survive both. |
| S13 | **Air Hockey is untouched.** | No file outside `public/recroom/`, `docs/`, `tools/` and repo-level config is changed. Air Hockey's smoke test still passes and the game plays as before. |

**P1**

| # | Requirement | Notes |
|---|---|---|
| S14 | Installable from the home screen as its own app, opening offline. | Needs Rec Room's own service worker and manifest; see 10.4. |
| S15 | How-to-play sheet per game. | Short, with a picture of the two iPads and the seats. |
| S16 | Start the seam gap from Air Hockey's saved value when Rec Room has none. | Read-only; both apps share an origin. |
| S17 | Works through the optional Node LAN server as well as direct. | The hosted static path comes first. |
| S18 | Diagnostics readout (round trip, link type, fps) in the pause menu. | Useful on real iPads. |

**P2 (design for, do not build)**

- A game module contract clear enough that darts, bowling and alley roll plug
  in as new folders (see 10.2).
- Per-game input variations built on the same flick (for example a dart that
  flies instead of slides).
- Moving Air Hockey onto the Rec Room shell.

### 8.2 Flick

**P0**

| # | Requirement | Acceptance |
|---|---|---|
| F1 | The shooter picks up their puck anywhere in the approach area and can move it freely before shooting. | The puck follows the finger with no lag on the shooter's own screen. |
| F2 | Release sets the shot: velocity is taken from the finger's movement over a short window just before release. | A slow push and a fast push give clearly different distances. Direction follows the finger. |
| F3 | A near foul line ends the hold. If the finger carries the puck over it, the puck releases there at its current velocity. | Nobody can carry a puck to the scoring end. |
| F4 | A release below a minimum forward speed is not a shot. | The puck returns to the shooter and the turn is not used. |
| F5 | On two iPads, the shooter's own device starts the puck moving at once and the host confirms. | No visible pause between release and motion on the guest's iPad, and no visible snap when the host's result arrives in normal play. |

**P1**

- A top speed cap and a friction value tuned so a relaxed flick lands mid-table.
  Both are tuning values exposed in one place.
- A faint guide for a first-time player (for example a ghost puck showing a
  flick), dismissed after the first real shot.

### 8.3 Shuffleboard

**P0**

| # | Requirement | Acceptance |
|---|---|---|
| G1 | **Table.** Scoring end with three zones worth 1, 2 and 3, the 3 nearest the far edge. A far foul line sits just past the seam on the far iPad. | Zones and lines are readable from both seats. No scoring zone or foul line falls inside the bezel gap. |
| G2 | **Pucks.** Four per player in two clearly different colours. | Colours are distinguishable for colour-blind players (shape or marking as well as colour). |
| G3 | **Order.** Players alternate one puck at a time, eight shots a round. | The table spins between every shot (S6). |
| G4 | **Physics.** Pucks slide with friction, collide with each other, and fall off the sides and the far end. No rails. | A puck that leaves the surface is out for the round and is shown falling away. Collisions transfer speed believably. |
| G5 | **Short pucks.** A puck that stops before fully crossing the far foul line is removed. | This also guarantees no puck comes to rest in the bezel gap. |
| G6 | **Scoring.** At the end of a round only the player with the deepest puck scores. They score every one of their pucks that lies deeper than the other player's deepest puck. | A puck counts for a zone only when it is fully past that zone's line; touching a line scores the lower value. A puck overhanging the far edge scores 4. Worked examples are covered by the headless test. |
| G7 | **Round summary.** After the eighth puck settles, the counting pucks are highlighted and the points are added on the scoreboard. | Both players see the same summary, each the right way up. |
| G8 | **Hammer.** The winner of a round shoots first in the next, so the other player has the last shot. The first round's order is random. If nobody scores, the order stays. | Shown before each round. |
| G9 | **Match.** First to 15 wins. | Options of 11 and 21. The choice is remembered. |
| G10 | **Bot** with Easy, Medium and Hard levels for solo play. | Easy is beatable by a child. Hard aims for knock-offs and for the 3 zone, and uses the hammer sensibly. The table spins for the bot's shots the same way it does for a second player. |
| G11 | **Sound**, synthesized as in Air Hockey (no audio files): puck slide, puck-to-puck knock, puck falling off, table spin, scoring, win and lose. | Toggle in the lobby and the pause menu. |

**P1**

- Slow-motion close-up or replay of a decisive knock-off.
- Small celebration when a hanger is scored.
- A practice lane (no opponent, unlimited pucks) to learn the flick.

### 8.4 Site entry (in the separate JustinNikolaus.com repo)

**P0, done only when the game is ready to be linked**

| # | Requirement |
|---|---|
| W1 | `site/vercel.json`: add `/recroom` and `/recroom/(.*)` redirects to the Pages URL, matching the two `/airhockey` entries. |
| W2 | `site/games/index.html`: add a third card, "Rec Room", after Air Hockey and Claw Game, linking to `/recroom`, with a cover image and a one-line description. Update the page's meta description. |
| W3 | A cover image in `site/games/` in the same style and size as the two existing covers. |

## 9. Look and feel

- **Direction:** a basement games room. Wood lane with a glossy finish, felt in
  the gutters, brass fittings, a chalk scoreboard. Warm light, not glow.
- **Must not look like Air Hockey.** Different palette, type and sounds.
  Components can be borrowed and re-skinned.
- **Review page before styling.** Build a page under `docs/ideas/` (the
  existing review-page pattern, with the feedback buttons) showing two or
  three style directions for the lobby, the game picker, the shuffleboard lane
  and the chalk scoreboard. Justin picks one, then the real screens are styled
  once.
- **Drawing:** canvas, as in Air Hockey. Whether any image assets are used is
  decided at the style review.

## 10. Technical notes for the builder

These are facts about the repo as it stood on 2026-12-05 and a suggested
shape. Check them before relying on them.

### 10.1 What exists and can be reused

- `public/transport.js` is game-agnostic. `createTransport({ kind, appId,
  onMessage, onPeer, onState, onNearby })` returns `host`, `join`, `leave`,
  `send`, `watchNearby`, `announce`, plus `state`, `code`, `rtt`,
  `peerPresent`. Air Hockey passes `appId: 'two-ipad-air-hockey'`; room names
  are built from the `appId`, so a different one keeps the two apps apart.
- `public/vendor/qrcode.js` and `public/vendor/trystero.js`.
- The world model, described in the README under "One world, two windows": one
  coordinate space in CSS pixels of the host screen, guest half `y ∈ [0, H]`,
  seam gap `y ∈ [H, H+G]`, host half `y ∈ [H+G, 2H+G]`. The guest's view flips
  both axes. `PX_PER_MM = 132 / 25.4` converts the gap from millimetres.
- `public/main.js` holds the lobby, pairing flow, ready handshake, seam
  calibration, reconnect handling and pause menu, mixed with the hockey loop.
  **Borrow from it by copying; do not edit it.**
- `public/audio.js` (Web Audio synth) and `public/fx.js` (particles, shake) as
  patterns to copy from.
- `tools/sim-smoke.mjs` as the pattern for a headless rules test.
- `docs/ideas/` (`ideas.css`, `feedback.js`) as the pattern for review pages.
- `.claude/launch.json` has a `static` config serving `public/` on port 8080,
  so Rec Room is at `http://localhost:8080/recroom/`. Two browser tabs stand in
  for host and guest. A background tab's animation frames pause, so bring the
  tab under test to the front.

### 10.2 Suggested shape

```
public/recroom/
  index.html, style.css, manifest.webmanifest, sw.js, icons/
  main.js          lobby, picker, pairing, calibration, pause, post-match
  lane.js          world <-> screen mapping per role, table angle, spin
  turns.js         whose turn, hand-over, input gating
  flick.js         pointer tracking, release velocity, foul line
  audio.js, fx.js
  games/
    shuffleboard/  sim.js (rules, physics, scoring), view.js, bot.js
tools/recroom-smoke.mjs
docs/ideas/rec-room-style.html
```

A game module should give the shell roughly: an id and name, a `createSim`
that accepts shots and reports "settled", a view that draws in lane
coordinates, and a bot that returns a shot. Write this contract down before
splitting work between workers.

### 10.3 The spin

One workable approach: keep the sim in fixed **lane coordinates** (approach end
to scoring end) and treat the table angle as a mapping from lane to table. Each
device already maps table to screen (host as is, guest rotated 180 degrees).
A turn change animates the table angle through 180 degrees about the centre of
the seam gap on both devices. The sim never rotates anything; only the mapping
changes, so resting pucks cannot drift.

### 10.4 Traps

- **Service worker scope.** Air Hockey's `public/sw.js` is registered at the
  Pages root, so its scope covers `/recroom/` too. Online it fetches from the
  network, which is harmless. Offline it would answer a `/recroom/` navigation
  with Air Hockey's `index.html`. Rec Room needs its own worker at
  `public/recroom/sw.js`; the narrower scope takes precedence for Rec Room
  pages once installed. Use a cache prefix other than `ah-`, because Air
  Hockey's worker deletes caches with that prefix. The Rec Room worker must
  also cache `../transport.js` and `../vendor/*`.
- **Manifest.** Rec Room needs its own manifest with `id`, `start_url` and
  `scope` under `./recroom/`, or the home-screen app opens Air Hockey.
- **Shared file drift.** Rec Room depends on Air Hockey's `transport.js`. A
  later change to that file for Air Hockey's sake affects Rec Room. Re-test
  both when it changes.
- **Settings.** Use a new storage key (Air Hockey uses
  `twoIpadHockey.settings.v1`). Both apps share an origin.
- **Deploy.** `.github/workflows/pages.yml` publishes all of `public/` on every
  push to `main`. Anything merged to `main` is live, linked or not.
- **Real iPads.** Air Hockey had not been tested on real iPads when the project
  notes were last updated. Treat touch behaviour, frame rate and the seam on
  real hardware as unverified.

## 11. Phasing

| Milestone | Contents | Done when |
|---|---|---|
| **M1. Flick and spin prototype** | Unstyled lane on two paired iPads and in pass and play. Flick a puck, it crosses the seam, slides, stops; the table spins; the other player flicks. Puck-to-puck collisions. No rules, score, bot or art. Published unlinked at `/recroom/` with a `noindex` tag, after Justin approves the push to `main`. | Justin has tried it on two real iPads and signed off on the flick feel and the spin, or given tuning notes that were applied. |
| **M1b. Style review** (alongside M1) | Review page with two or three Rec Room style directions. | Justin has picked one. |
| **M2. Shuffleboard rules** | Zones, fouls, falling off, round scoring, hammer, match to 15, round summary, headless test. | A full match plays correctly in pass and play and on two iPads. |
| **M3. Shell and style** | Lobby, picker with teasers, calibration, pause, post-match, reconnect, scoreboard and HUD, sound, all in the chosen style. | Every P0 in 8.1 passes. |
| **M4. Bot** | Easy, Medium, Hard. | Solo play works at all three levels. |
| **M5. Release** | Service worker and manifest, how-to-play, README section, site redirect and games card. | Linked from `justinnikolaus.com/games` and played end to end on real iPads. |

Later, each as its own planning session and release: darts, bowling, alley roll.

## 12. How we will know it worked

This is a personal project with no analytics, so success is judged by hand.

- **Flick:** after five practice shots, a player can land a named zone at least
  half the time. No visible delay between release and motion on either iPad.
- **Spin:** a first-time player understands, without being told, that the table
  turned and it is now their go.
- **Seam:** a puck crossing between the iPads does not appear to jump or pause
  once the seam is calibrated.
- **Setup time:** from two iPads on the home screen to the first flick in under
  a minute.
- **Rules:** the headless test covers the scoring cases in G6, and a full
  match on two real iPads finishes with the correct score.
- **Reach:** a second game is added later without changing shell files other
  than the picker list.
- **No regressions:** Air Hockey's smoke test passes and it plays as before.

## 13. Open questions

| # | Question | Who | Blocking? |
|---|---|---|---|
| Q1 | What is the alley-roll game called? "Skee-Ball" is a registered trademark and cannot be used. "Alley Roll" is the placeholder on the picker. | Justin | No |
| Q2 | Who makes the cover image for the `/games` card, and in what style? | Justin | Blocks M5 only. |
| Q3 | Are image assets (wood grain, felt) used, or is everything drawn in code as in Air Hockey? | Justin, at the style review (M1b) | No |
| Q4 | Exact lane proportions, zone depths, friction and speed cap. | Builder, tuned during M1 with Justin | No |
| Q5 | Darts throw model. | Separate planning session | No |

## 14. Working agreements for the build

- Act as lead planner on sizeable passes: write the interface contract first,
  give cheaper workers disjoint files, review their work, and keep wiring and
  integration for the lead.
- Ask Justin before each commit and before any push to `main`.
- Keep everything working on the hosted static path first. Never add a server
  dependency for play.
- State plainly what was verified in a browser and what still needs real iPads.
