# Air Hockey in Rec Room: the runner (as built, 2026-12-20)

The standalone Air Hockey (`public/index.html`, `public/main.js` and the modules beside it) comes
into Rec Room with no change to its play: the same physics, rules, mallet control, two-device link,
picture, sounds and instant replay. Only the wrapper is Rec Room's: its menus, pairing, pause menu,
and a result card with tickets.

## 1. Files

| File | What it is |
| --- | --- |
| `public/recroom/games/airhockey/core/sim.js`, `bot.js`, `fx.js`, `twists-view.js`, `view.js`, `audio.js` | Copies of the files of the same name in `public/`. All are byte for byte the same except `twists-view.js`, which carries one declared patch (section 13.4). `node tools/airhockey-core-check.mjs` fails on any other difference. |
| `public/recroom/games/airhockey/core/patches/twists-view.js.patch` | The declared patch: a unified diff with what and why at the top (section 13.4). |
| `public/recroom/games/airhockey/play.js` | `createPlay(o)`: the runner. The game runtime of `public/main.js`, ported. |
| `public/recroom/games/airhockey/result.js` | `createResult(o)`: the result card with the ticket strips. |
| `public/recroom/dev/airhockey.html`, `airhockey.js` | One device (`?play=bot|pass`), or one iPad of two (`?mode=host|guest`, BroadcastChannel link). |
| `public/recroom/dev/airhockey-duo.html`, `airhockey-duo.js` | Host and guest in two iframes head to toe, `?lat=<ms>` delay each way, cut and restore the link. |

The core copies were not edited for the first batch; the second batch patched `twists-view.js` only (section 13.4). `view.js` gets its own full-window canvas (section 4),
`audio.js` its own AudioContext (section 7), `sim.js` is DOM-free.

## 2. Ways to play

| Rec Room | Standalone | Who simulates |
| --- | --- | --- |
| `mode` 'host' / 'guest' (two iPads) | `play: 'duo'` | The host only. The guest sends its mallet and draws the host's snapshots (with prediction). |
| `mode` 'solo', `bot` set | `play: 'bot'` | This device; the sim's bot plays the far mallet. A missing or odd `bot` is 'medium'. |
| `mode` 'solo', `pass` true | `play: 'pass'` | This device; one finger per half. |

## 3. The runner interface

`createPlay(o)` reads: `canvas`, `ctx` (cleared once and left alone), `mode`, `cfg` (`{W, H, G}`:
host its own `ownCfg()`, guest the host's from its `cfg` message), `ah` (`{target: 5|7|11, comeback,
mode}`; a missing or odd value becomes `{target: 7, comeback: true, mode: 'classic'}`; a mode
outside Rec Room's eleven (section 13.1) becomes 'classic'; `twist` with mode 'random' is a dev aid,
kept only when it is one of Random's five), `bot`, `pass`, `send`, `rtt`, `peerPresent`, `onNotice`, `onLeave`,
`audio` (only `audio.enabled` is read), `tickets`, and two optional extras: `bufferedAmount()` (the
link's send buffer; see section 6) and `diag` (dev pages: the standalone's diagnostics panel).
`cw`, `ch`, `dpr` and `tuning` are not used.

It returns:

| Member | What it does |
| --- | --- |
| `frame(now, blocked)` | One frame: the standalone's `frame()` body. `blocked` true is the standalone's open menu: on one device the game pauses (sim frozen, replay clock stopped, fingers dropped); on two iPads it does not pause (the standalone's rule: a two-iPad game cannot pause the other iPad). Also follows `o.audio.enabled` (mutes `core/audio.js`). |
| `backgroundTick()` | Nothing. The standalone's frames stop with a hidden page, and so does this; the guest sees the host freeze, as with the standalone. |
| `lastTick` | `performance.now()` of the last `frame`. |
| `resize()` | `view.resize()`. The world stays the one the match began with, as in the standalone (its `cfg` is built once per match). |
| `dispose()` | Removes the canvas, its listeners, the card and strips, timers, body classes. The shared audio instance stays for the next match. |
| `onMessage(msg)` | The protocol of section 5. |
| `onPeer(ev)` | The standalone's `onPeer` and `pairUp`: 'left' freezes the host (frozen sim, score kept), drops fingers and the latency readout; 'joined' / 'rejoined' sends the host's `cfg` again (resume, score intact) and re-announces the calibration ring. |
| `sync()` | Host: sends `cfg` (main.js calls it once for a host; this is what builds the guest's runner). |
| `resync()` | Guest: sends Rec Room's `sync`; the host answers with `cfg`, which resets the guest's drop count. |
| `applyState()` | Nothing: Air Hockey sends no `state` (its snapshots are its state). |
| `restart()` | The standalone's Restart: the host (or the only device) restarts the sim; a guest asks the host (`ahrestart`). |
| `underWay` | true in 'countdown', 'play' and 'goal', and in 'over' before the card shows. |
| `requestCfg(cfg)` | Host: a new seam gap from the shell's bar (`cfg.G`), applied at most every 90 ms through `sim.setGap` (only in phase 'ready', as in the standalone). A gap asked for after the countdown began is kept and applied when the next match is in 'ready'. W and H are ignored. |
| `setCalib(on)` | Host: the shell's calibration bar opened or closed; draws the ring here and tells the guest to draw it (`ahcalib`). |
| `prime()` | `core/audio.js` `unlock()` (the shell calls it on pointerup, touchend, click, keydown). |
| `tuningMeta: []`, `tuning: {}`, `setTuning()`, `resetTuning()` | Nothing to tune. |
| `debug()` | The standalone's `window.__dbg()` contents, for the console and dev pages. |
| also | `role`, `cfg`, `sim`, `view`, `phase`, `snapshot`, `overShown`, `result`, `canvasRink`. |

## 4. Canvas, menu button, ticket stack

- The view draws on its own `<canvas class="ah-rink">`, `position: fixed; inset: 0; z-index: 1`,
  inserted right after the shell's canvas: above it, below the Menu button (z 6), the overlays (z 20),
  the strips layer (z 22) and the toast (z 40). Pointer handling is on that canvas as the standalone
  has it on `#rink`: `setPointerCapture`, coalesced events, the "jump" first sample.
- The Menu button. Rec Room's sits top right, 48 px, opaque. On two iPads the top edge of each screen
  is the seam, and `view.js` draws the other player's score in the top right corner of each screen
  (`drawHud`, duo branch; on one device the computer's or Player 2's score is in the rink's top right
  too). The standalone keeps its button top left, 44 px, faint (`rgba(255,255,255,0.07)`), fading to
  0.35 after 3 s without a touch. While an Air Hockey runner exists, CSS the runner injects
  (`#rr-ah-styles`, scoped by `body.rr-ah`, plus `body.rr-ah-dim` for the fade) gives the button the
  standalone's place and look. The classes are removed in `dispose()`.
- The ticket stack. The booth already hides the stacks during a game unless a strip is out
  (`booth.setPlaying(true)`, CONTRACT.md 38.1); the card's strips are cleared when a new match starts,
  so the stacks show only with the result card.

## 5. Messages

`t: 's'` and `t: 'input'` are kept exactly: `public/transport.js` sends those two on its fast channel
(newest replaces one waiting). Rec Room's `main.js` does not consume either. The rest were renamed
where Rec Room's shell owns the name; the others got a short prefix so they can never collide:

| Standalone | Rec Room | Direction | Contents |
| --- | --- | --- | --- |
| `s` | `s` | host to guest | the sim snapshot plus `ev` (events since the last send) and `sk`, unchanged |
| `input` | `input` | guest to host | `{x, y, ts, j?}`, unchanged |
| `config` | `cfg` | host to guest | `{game: 'airhockey', W, H, G, ah: {target, comeback, mode, twist?}}` (`twist` only for the dev aid; Random's twist of the match is never in it, it rides on the snapshots' `tw`). main.js builds the guest's runner from the first (`buildGuest`, `o.cfg` from W, H, G and `o.ah` from `ah`); later ones (gap changes, resume) reach `onMessage`. The guest computes the rest of the cfg with the same `buildCfg` formulas, so it equals the host's. |
| `ready` | `ahready` | guest to host | |
| `calib` | `ahcalib` | host to guest | `{on: 0|1}` |
| `restart` | `ahrestart` | guest to host | |
| `use` | `ahuse` | guest to host | Battle item |
| `rpskip` | `ahskip` | either | skip the instant replay |
| (pair-up) | `sync` | guest to host | Rec Room's own; main.js forwards it to the host's runner, which answers with `cfg` |

The shell adds `gm` (the game's number) to every message; the runner ignores it.
Send rules, unchanged: the host sends a snapshot at most every 15 ms and only while the link's send
buffer is under 64 KB (with p2p the standalone reads no buffer, so the rule never holds back; Rec Room
uses p2p); events between sends are queued (200 at most) so none is lost; the guest sends its newest
mallet sample at most every 15 ms.

## 6. Geometry

`buildCfg` is the standalone's, formulas unchanged: `puckR = round(base * 0.035)`, `malletR =
round(base * 0.055)`, `goalW = round(W * 0.36)`, `base = min(W, H)` on two iPads and `W` on one
device. Two iPads: W, H, G are Rec Room's `ownCfg()`: `W = round(innerWidth)`, `H =
round(innerHeight)`, `G = round(clamp(gapMm, 0, 60) * 132 / 25.4)`. The standalone uses
`innerWidth`, `innerHeight` (integers already) and `round(gap * 132 / 25.4)`: the same numbers on the
same iPad and the same gap in mm. (Rec Room's saved gap and the standalone's are separate settings;
both default to 16 mm, which is 83 px.) One device: the standalone's own window formula. `botLevel` in
a two-iPad cfg is always 'medium' (the sim ignores it there; the standalone put its saved level in).

## 7. Sound

`core/audio.js`, one instance per page (module level), made on first use and kept across matches.
Unlocked in `prime()` and on every pointerdown on the rink. Muted whenever `o.audio.enabled` is false,
checked every frame. `setPerspective(role)` and `onEvents(ev, snap)` are called exactly where the
standalone calls them (silent during an instant replay; the guest's predicted hit plays at once).
Rec Room's own audio (button taps, ticket sounds) is unaffected.

## 8. Result card and tickets (`result.js`)

The standalone's game-over sheet is not used. 700 ms after the phase turns 'over' (the standalone's
beat) the card shows: "You win" / "You lose" (two iPads), "You win" / "The computer wins", or "Player 1
wins" / "Player 2 wins" (Player 1 is the near half on one screen); the score, this player's first
(Player 1's on one screen); the number of goals; the ticket strips; Play again; Change game. The card
sits high, strips hang from slots in its bottom edge as on cornhole's and bowling's cards, paper
`PAPER_OF.airhockey` ('lilac'). Strips: two iPads one (`me`); against the computer two (`me`, `bot`);
two on one screen two (`me` for Player 1, `p2` for Player 2). Each prints
`payout('airhockey', { goals, against, won })` for its seat. `waitForTickets` locks both buttons while
another player's tickets are still on a strip (CONTRACT.md 39.3). The card hides and the strips clear
when the phase leaves 'over' (a rematch on either iPad). A touch on the rink in 'over' does nothing (the
card covers the rink; the standalone's "tap to play again" is not used, though the view still draws
those words faintly behind the card's dimmed backdrop).

Play again follows cornhole's rule on two iPads: either player may press it, the host starts the new
match on both (a guest's press sends `ahrestart`; with the other iPad away the guest sees "Waiting for
the other iPad…"). This is also the standalone's rule (the host's Rematch, the guest's "Ask for a
rematch" which the host's sim obeys at once). Change game calls `o.onLeave`.

## 9. Disconnect and return

As the standalone: while the other iPad is away the host's sim is frozen (no step, no snapshots) and
the score is kept; on its return the host sends `cfg` again and play resumes. The notice is the shell's
own toast ("The other iPad dropped off. Waiting for it to come back…", then "The other iPad is back."),
which Rec Room's other runners use; the runner adds no overlay of its own. The standalone's rotate hint
(portrait only on two iPads) is not carried over.

## 10. Ported from `public/main.js`

| Function or block (public/main.js) | In Rec Room | How |
| --- | --- | --- |
| `PX_PER_MM` | play.js | verbatim |
| `TWIST_IDS`, `MODES`, `BOT_LEVELS`, `TARGETS` | play.js | verbatim (used to check `o.ah`) |
| `buildCfg(play)` | play.js `buildCfg(play, ah, botLevel, world)` | Formulas verbatim. Takes W, H, G from Rec Room on two iPads instead of the window and the gap setting; target, mode, comeback and botLevel from arguments instead of `settings`; the `?twist=` dev aid comes from `ah.twist`. |
| audio loading, `unlockAudio`, `applySound` | play.js `getAudio`, `prime`, `frame` | Static import instead of a lazy `import()`; one module-level instance; unlock on rink pointerdown and `prime()`; mute from `o.audio.enabled` instead of the sound setting. |
| app state variables | play.js closure | Same names and meaning, per runner instead of per page. `menuOpen` is the shell's `blocked`; `peerPresent` follows `onPeer`. |
| `setLatency` and the 1 s latency timer | play.js | Reads `o.rtt()` instead of `tr.rtt`. |
| `onPeer`, `pairUp` | `play.onPeer` | Verbatim game parts; the toast is the shell's. |
| `onMessage` | `play.onMessage` | Verbatim cases; renamed types (section 5); `sync` answered with `cfg`. |
| `startAsHost` | play.js | Verbatim, but the first `cfg` goes out from `sync()` (main.js calls it after building the runner). |
| `startAsGuest` | play.js | Verbatim, minus `updateOverlays`. |
| `startLocal` | play.js | The game parts verbatim (no transport to close). |
| `rebuildView` | play.js | Verbatim, on the runner's own canvas. |
| `beginPlay` | play.js | The game resets verbatim; the lobby, menu and wake-lock parts are the shell's; no own rAF (the shell calls `frame`). |
| `stopGame` | `play.dispose` | Teardown instead of a return to the lobby. |
| `adjustGap`, `applyGap` | play.js | Same 90 ms throttle and `sim.setGap`; the step comes from the shell (`requestCfg`) instead of the runner's own stepper; a refused gap waits for the next 'ready' instead of resetting the shown number (the shell owns it). |
| `syncCalib` | play.js | Verbatim but for the bar (the shell's); `!calibDone` follows `setCalib`. |
| `syncOver` | play.js | Same 700 ms; shows `result.js` instead of `#over`. |
| `openChangeMode`, `cancelModeChange`, `applyModeChange` | not ported | Rec Room's Change game and lobby replace them. |
| `currentPhase`, `requestRestart`, `ownsSide`, `useItem`, `moveMallet` | play.js | verbatim (messages renamed) |
| canvas `pointerdown` | play.js `onDown` | Verbatim, but a touch in 'over' does nothing (the card has Play again) instead of restarting after 700 ms; also unlocks audio. |
| canvas `pointermove`, `pointerup`, `pointercancel`, `lostpointercapture`, `contextmenu` | play.js | verbatim |
| document `gesturestart`, `dblclick`, `touchmove` guards | not ported | Rec Room's page has its own (`touch-action: none`, `gesturestart`, `dblclick`, `contextmenu`). |
| diagnostics (`diag`, ring buffers, `resetDiag`, `stdev`, `diagFrame`, `noteArrival`) | play.js | Verbatim; on only with `o.diag` (dev pages), as the standalone's setting is off by default; `kind` reads 'p2p'. |
| instant replay (`rbClear`, `rbIdx`, `rbPush`, `replayReset`, `skipReplay`, `noteGoal`, `buildClip`, `scoringPuck`, `tickReplay`, `replayFrame`, `lerpPuck`, constants) | play.js | verbatim (`rpskip` renamed `ahskip`) |
| guest prediction (`pred`, `suppress`, `mal`, `resetGuestFeel`, `guestMalletR`, `guestInset`, `feedMal`, `evTime`, `dropPredictedHit`, `predConfirmed`, `hasGlitch`, `advanceExtras`, `renderGuest`, constants) | play.js | verbatim |
| `frame()` | `play.frame` and `frameBody` | Verbatim body. Driven by the shell's rAF; reads `performance.now()` itself as the standalone does. The 64 KB rule reads `o.bufferedAmount()` (0 when absent, as p2p gives the standalone). A gap waiting for 'ready' is applied here. |
| `trackPhase` | play.js | verbatim |
| `openMenu`, `closeMenu` (pause parts) | `play.frame(…, blocked)` | `paused = not duo`, fingers dropped, `lastFrame` reset on close. The menu itself is Rec Room's. |
| `wakeMenuBtn` | play.js | Same 3 s fade, by a body class on Rec Room's button. |
| `window.__dbg` | `play.debug()` | verbatim contents, plus arrival stats |
| `updateRotateHint`, lobby, nearby tables, waiting screen, QR, transport, sessions, menu rows, how-to sheet, lobby background, wake lock, service worker, `boot` | not ported | Rec Room's shell. |

## 11. What the shell may want (for the lead)

- The Tuning row shows for the host / single device (`show(el.mTune, isAuthority() && !in3d)`) and
  opens an empty panel for Air Hockey. Hide it when `play.tuningMeta` is empty.
- When the countdown starts while the shell's calibration bar is open, the runner stops drawing the
  ring (the standalone's rule) but the bar stays until Done. The standalone hid its bar then.
- Optional: pass `bufferedAmount: () => session.transport.bufferedAmount` if the transport ever gives
  one (p2p gives none today, which matches the standalone).

## 12. Checked (2026-12-20, desktop Chrome in the Browser pane, no real iPads)

- `node tools/airhockey-core-check.mjs`: the six copies are identical. `node --check` on every file written.
- One device against the computer (820 x 1180): ready by pressing, countdown, a scripted finger (pointer
  events every 16 ms) scored 5 to 0 at first to 5 against Easy; the instant replay played after each goal;
  the card read "You win, 5 - 0", 18 tickets (10 for five goals, 5 shutout, 3 win) and the computer's 2;
  Play again started a fresh match and hid the stacks; Change game called `onLeave`. Medium, Hard and
  Impossible each start and play. The shell's `blocked` froze the sim and dropped the finger; unblocked, it went on.
- Two on one screen: two fingers, one per half, moved both mallets at once; both readied; a match to 5
  showed "Player 1 wins" with both strips, the buttons locked until both strips were torn.
- Two iframes (`airhockey-duo.html`): the guest's cfg equals the host's (W 820, H 1180, G 83, puck 29,
  mallet 45, goal 295, `ah` from the host); both readied, the countdown ran on both; snapshots arrived at
  the host's frame rate (50 a second in this pane, whose frames run at 50 Hz; 60 at 60 Hz and above, the
  15 ms rule); the guest's mallet moved on the host; the instant replay played on both; the end showed
  "You win 5 - 2" on the host and "You lose 2 - 5" on the guest with the right tickets; the guest's Play
  again (after both strips were torn) restarted both. Cutting the link froze the host's sim and kept the
  score; restoring it resumed. With `?lat=60`: 11 predicted hits shown at once on the guest in 20 s,
  4 confirmed by the host, 1 duplicate host hit sound suppressed, 10 timed out at 250 ms (the scripted
  finger's hits are glancing; on real fingers the share is not known).
- Side by side with the standalone at 820 x 1180, against the computer: the same cfg (708 x 590, puck 25,
  mallet 39, goal 255), the same picture, and the same screen pointer path gave the same host mallet
  positions in both, sample for sample.
- The real shell (`/recroom/`): One iPad, Air Hockey, first to 5, Easy: played to 5 to 0, the Menu paused
  the game, the card and tickets showed, Change game went back to the games list and left nothing behind.
  Two tabs paired through the real lobby: the room's pick built the host and the guest (the guest's cfg
  from the host's `cfg` with `ah`), snapshots reached the guest over the real link at 50 a second, the
  guest's ready press (`ahready`) reached the host and the match began. Only one tab can be in front, so
  the guest's mallet over the real link was not driven (the iframe page covers that path).

## 13. The modes (second batch, 2026-12-20)

The owner chose which of the standalone's sixteen modes come to Rec Room, and of Blackout: "I dont
want the puck to be the source of light (its too easy). It needs to be the paddles and maybe when
the puck hits the walls." Otherwise no change to play or physics, and nothing at the top of
`public/` is touched.

### 13.1 The eleven

Classic, Bumpers, Bombs, Glitch, Battle, Twin Puck, Moving Goals, Blackout, Shrinking Rink, Turbo,
Random (ids `classic bumpers bombs glitch battle twinpuck movinggoals blackout shrinking turbo
random`). Left out: Hot Potato, Mines, Ice, Gravity Well, Wind. The same list is in play.js `MODES`,
main.js `AH_MODES` and lobby.js `AH_MODE_NOTES`. Every mode is the standalone's own, unchanged,
except Blackout's lighting (13.3) and Random's pool (13.2).

### 13.2 Random

The standalone's rhythm: a new twist at the start of each match (the first, and each Play again or
New game), drawn uniformly from the twists other than the current one. In Rec Room it draws only
from twinpuck, movinggoals, blackout, shrinking and turbo (play.js `RANDOM_POOL`).

This is done from outside the sim, so `core/sim.js` stays the standalone's file. The sim already
takes a forced twist (`cfg.twist`, the standalone's `?twist=` dev aid, which its `pickTwist` returns
as is). For Random, play.js `newSim()` hands the sim its own copy of the cfg with
`twist: nextTwist(null)`, and `restartSim()` sets `sim.cfg.twist = nextTwist(current)` before every
`sim.restart()`. The view's cfg, and so the guest's, carries no twist: every screen learns the twist
from the snapshots' `tw`, as in the standalone. With the dev aid (`ah.twist`, one of the five) the
twist stays fixed, as in the standalone.

### 13.3 Blackout's light

`core/twists-view.js` `drawDark`, as patched:
- No light at the puck, and no gold glow on it. Away from the lights the puck shows only through the
  standalone's 93 percent dark, which is next to nothing.
- Each mallet is a lantern of `MALLET_LIGHT_K` = 3.5 mallet radii (it was 1.6; 3.5 is the size the
  puck's light had). The guest's own mallet light follows its finger, as before.
- A wall hit lights `WALL_LIGHT_K` = 3 mallet radii around the hit point, fading out over
  `WALL_LIGHT_MS` = 500 ms and shrinking to three quarters as it fades; up to `WALL_LIGHT_N` = 8 at
  once.
- The goal mouths stay faintly lit as before.
- The rule line on the twist's announce card reads "Lights out. The mallets glow, and the puck
  flashes where it hits a wall."

The wall hits are the sim's own `'wall'` events (a rail bounce above the tick threshold, at the
puck's centre, from either puck). `view.js` already hands every snapshot event to the twist layer's
`onEvent`, on the host, on one device, and on the guest (whose events ride on the snapshots), so
the patch only adds a `'wall'` case there and `view.js` and `play.js` needed nothing. Both screens
light the same world spots; the guest's light starts one link delay later. Blackout inside Random is
the same code.

### 13.4 Declared patches and the drift check

`tools/airhockey-core-check.mjs`: a core file with no patch must be byte for byte the standalone's.
A file with `core/patches/<file>.patch` (a unified diff, `#` lines at the top saying what and why)
must equal the standalone's file with the patch applied strictly (each hunk at its stated line, every
context and removed line exact). So an undeclared change to a copy fails, and so does a change to
the standalone that the patch no longer fits. To change a patch: edit the copy, then regenerate with
`diff -u --label a/public/twists-view.js --label b/public/recroom/games/airhockey/core/twists-view.js
public/twists-view.js public/recroom/games/airhockey/core/twists-view.js`, keeping the `#` header.

The only patch is `twists-view.js.patch` (13.3). `sim.js`, `bot.js`, `fx.js`, `view.js` and
`audio.js` are unpatched.

### 13.5 The Mode row

On Air Hockey's set-up screen, for all three ways to play, first of its rows: "Mode", eleven buttons
in the wrapping three-a-row grid the darts game row uses (`#setup-ahmode-row`, `#setup-ahmode`,
`data-ahmode`, `.seg.seg-wrap`), Classic first and chosen by default, Random last; under it one line
(`#setup-ahmode-note`) with the chosen mode's description, the standalone's own words from its mode
cards except Blackout's and Random's, which say what they do here. Kept as `ahMode`.

### 13.6 Checked (2026-12-20, desktop Chrome in the Browser pane, no real iPads)

- `node tools/airhockey-core-check.mjs` passes (five "same", `twists-view.js` "patched"); it failed
  (exit 1) on a changed constant in the patched copy, on an extra line in `sim.js`, and on a changed
  line outside the patch, each undone afterwards.
- Each of the eleven on the dev page against Easy, a scripted finger, at least two goals, no console
  errors, and the mode's own things in the snapshots: bumpers (bumper bounces), bombs (the finger
  touched two, two goals to the computer), glitch (glitch warnings and skips), battle (boxes
  collected; a tap on the item button used a freeze), two pucks, goal mouths moving 142 px each way,
  rails in by up to 177 px, turbo up to 3.8 times.
- Random: 300 restarts on one device gave blackout 61, movinggoals 60, shrinking 62, turbo 62,
  twinpuck 55, never the same twice running, none of the other three. On the two-frame page, 60
  restarts gave the guest the host's twist every time (blackout 9, movinggoals 14, shrinking 12, turbo
  12, twinpuck 13).
- Two frames: Bumpers, Battle (the guest's tap used its item), Twin Puck, Blackout and Random each
  played with the guest seeing the host's mode, pucks, obstacles and score. In Blackout both frames
  showed the mallet lights; wall-hit lights showed on the host and on the guest, and the guest drew
  as many wall events as the host sent.
- The real shell: the Mode row shows for the computer, for two on one screen and for two devices,
  with no sideways scroll at 390 x 844; Bumpers started on one device with its bumpers; in a paired
  room (two tabs) the host's Moving Goals reached the guest and its notice read "The other iPad
  picked Air Hockey, Moving Goals, first to 5." The other games' set-up rows show no Mode row.

## 14. Scenes (2026-12-23)

The wiring of `CONTRACT-airhockey-scenes.md` section 5: Arcade (0, default), Retro (1), Cosmic (2).
A scene is only the view's skin. Section 3's interface gains `o.look`, `play.looks`, `play.lookLabel`
('Scene'), `play.look`, `play.setLook(i)` and `debug().look`.

As built:

- `play.js`: `look` is `lookIndex(o.look)` or `DEFAULT_LOOK`, kept beside `cfg`, never inside it.
  `rebuildView()` builds with `createView(canvas, role, cfg, skinFor(look))`; its key is role, look and
  cfg. `setLook` on one device or the host swaps the view at once (`applyLook`) and the host sends
  `cfg` again. On a guest it sends `{ t: 'look', look }` and returns the name, or `''` if the send
  failed; its view changes when the host's `cfg` arrives.
- Messages (section 5): `cfg` carries `look`; new `look`, guest to host. A guest's `cfg` with the same
  world and another look swaps the view only and leaves `lastRendered`, so events already drawn do not
  fire again. Phase, pointers, prediction and score are untouched.
- `lobby.js`: `SCENES.airhockey`, so the set-up screen shows the Scene row above Mode for every way to
  play; `looks.airhockey` is null until chosen and reads as 0.
- `main.js`: no change. Its scene code (CONTRACT-scenes section 3) already covers a runner with
  `setLook`.
- `sw.js`: Air Hockey is loaded on demand and had no file in CORE; its runner, core, scenes and the
  three `setup-art/ah-*.jpg` are listed now. A new file a scene imports must be added there.
- `dev/airhockey.html?look=0|1|2` and `__ah.setLook(i)`; `dev/airhockey-duo.html?look=` and
  `__duo.setLook(i, 'host' | 'guest')`.

Checked (desktop Chrome in the Browser pane, no real iPads):

- Against the computer: `setLook` mid-rally left phase and score alone and did not pause; the same
  scene again did not rebuild; 3, -1, null and '1' returned `''`.
- Duo dev page: the host's change and the guest's request reached both; a repeated `cfg` rebuilt nothing.
- The real shell on one device: the set-up choice reached the game, the menu's Scene row changed it,
  and the set-up screen showed the new one afterwards. The pictures were not captured yet: a tile then
  is a dark empty frame with its name.
- Two tabs paired through the lobby: the host's set-up choice reached the guest, and menu changes on
  either reached the other.
- Not checked: offline use through the service worker, real iPads.
