# Handoff: build Cornhole and Pop-A-Shot (Rec Room games five and six)

Written 2026-12-15 at the end of the planning session. Justin wants a session
with **Fable as the lead** to build these.

## Before starting

1. **Wait for a clean tree.** On 2026-12-15 the `rec-room` branch had
   unfinished, uncommitted ticket work (fanfold tickets, Skee Ball's machine
   front, the paper test page; CONTRACT.md sections 33 and 34). Justin said he
   would wait until that is done. Run `git status`; if anything is uncommitted
   or another session is still writing in the folder, stop and ask Justin.
2. **Ask about commits.** Justin was asked whether the build may commit each
   milestone without asking and skipped the question, so there is no standing
   permission. Ask at the start. Never push, and never touch `main`, without
   his go-ahead for that push.

## What to read

1. `docs/rec-room/PRD-cornhole.md` and `docs/rec-room/PRD-popashot.md`: what
   to build, with Justin's ten answers each.
2. `docs/rec-room/PRD.md` and `docs/rec-room/CONTRACT.md` (sections 1, 18,
   29, 30, 32 onward): the room, turns, pairing, tickets.
3. The closest existing games: Shuffleboard (turns, sliding, bot) and
   Bowling's look B and hook for Cornhole; Skee Ball's stamped shots
   (`PRD-alley-roll.md` 9.3, `CONTRACT-alley.md`) for Pop-A-Shot.

## Order

Cornhole first (Justin's choice), all milestones through M3. Then Pop-A-Shot,
starting with its layout mockups (PRD-popashot.md 2.1), which need Justin's
pick before its two-iPad milestone.

## How to work (Justin's standing rule)

Act as lead planner. Write a contract per game first
(`CONTRACT-cornhole.md`, `CONTRACT-hoops.md`). Hand routine, token-heavy work
to cheaper workers on separate files, run them in parallel, keep `main.js`
wiring and the README yourself, review every result, verify in the browser
pane (two tabs for two iPads; front the tab under test, because a background
tab's animation pauses), finish with a read-only QA review and a fix round.
Static hosting only: no server in play. Say plainly what was checked in a
browser and what still needs real iPads (nothing in Rec Room has been played
on real iPads yet).

## Set aside

Coin pusher and pool (8-ball) were on Justin's shortlist on 2026-12-15; he
skipped their questions in the planning session. Do not build them.
