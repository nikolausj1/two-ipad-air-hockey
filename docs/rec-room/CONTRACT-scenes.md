# Rec Room: scenes, and choosing one before the game starts

Round of 2026-12-16. Written by the lead; the per-game details are in each game's own contract.

## 1. What a scene is

A scene is a game's whole look: the place, the light, the paint. Each game that has scenes has exactly
three, and the game's `tuning.js` exports their names, in order, as `LOOKS`.

| Game | `LOOKS` | Row label (`lookLabel`) |
| --- | --- | --- |
| Bowling | Fifties, Seventies, Cosmic | Lane theme |
| Darts | Pub, Arcade, Blacklight | Room |
| Cornhole | Backyard, Beach, Blacklight | Scene |
| Pop-A-Shot (hoops) | Classic, Retro, Blacklight | Scene |

Shuffleboard and Skee Ball have no scenes. (Shuffleboard has a view switch instead: section 4.)

## 2. The runner's side (every game with scenes)

`createPlay(o)`:

- `o.look` (integer, optional): the scene to start in. When it is an integer in range it wins over
  anything saved. The shell passes the lobby's choice on the host and on one device, and the host's
  `cfg.look` on a guest.
- `play.looks` the names, `play.lookLabel` the row's label, `play.look` the index in use.
- `play.setLook(i)` returns the scene's name, or `''` when `i` is no scene. It may be called at any
  time, also mid-game.
- Two iPads: the scene is one for both. The host decides; a guest's `setLook` asks the host
  (`{ t: 'look', look }`), the host applies it and tells both tables. The `cfg` message carries `look`.
- A scene change never restarts the game or moves anything: the same board, bags, balls and physics.

## 3. The shell's side (the lead's: lobby.js, index.html, main.js)

- The set-up screen has one row, `#setup-look-row`, three buttons, shown for the four games above with
  that game's label and names. The choice is kept per game in the lobby's settings (`looks[game]`).
- Pop-A-Shot gets a set-up screen (it had none): the scene row, then Start.
- Cornhole's "Where" row is gone: the scene row replaces it, and the menu's "Board paint" row becomes
  "Scene".
- A scene changed from the in-game menu is written back to the lobby's settings, so the next game
  starts in it.

## 4. Shuffleboard's view

Menu row "View: Overhead | First person" (default Overhead). One for both iPads (it is in the host's
tuning, `view3d: 0 | 1`). The first-person view is `games/shuffleboard/view3d.js`
(CONTRACT-shuffle3d.md).

## 5. As built (2026-12-16)

- The first-person canvas is created by `main.js` `syncView3d()` only while `tuning.view3d` is on, and its
  CSS size is set there (`sizeView3d()`): the view sets only the bitmap, which is larger than the screen
  on any iPad. A guest asks with `{ t: 'view', v }`; the host changes its tuning and both follow the `cfg`.
  If WebGL2 or the module is missing the overhead view stays and a line says so. `sw.js` lists the two
  modules in CORE because they are the only ones loaded on demand.
- Pop-A-Shot on two iPads has a host-only menu row "Camera: Flat | Angled | Deep" (`HOOPS_CAMS` in
  `main.js`): three sets of the `duo*` camera numbers, applied through `play.setTuning`, so they take
  effect between games and are kept on the host. Flat is the picture as shipped and the default.
- The screen stays on through `wake.js`: the Screen Wake Lock API, asked for again at every touch and
  whenever the system lets go, and a silent looping video (inside the file as a data URI) where there
  is no API or a Home Screen app is refused. The in-game menu says which of these is happening. None
  of this was checked on a real iPad.
- Checked with two browser tabs paired as a real table: the scene chosen on the set-up screen reaches
  the guest, a guest's change of scene or view reaches both, and a flick in the first-person view
  crosses the seam.

## 6. Shuffleboard's view on the set-up screen (2026-12-16)

- Shuffleboard's set-up screen has the same row as the scene games, `#setup-look-row`, labelled `View`
  with two buttons, `Overhead` and `First person` (the third button hides itself). `SCENES.shuffleboard`
  in `lobby.js` has `saved: TUNING_KEY, field: 'view3d'`, so before this iPad has chosen, `lookOf` shows
  the view the game last used. `TUNING_KEY` is exported by `lobby.js` and used by `main.js`.
- The choice is kept like the others, in `settings.looks.shuffleboard` (0 Overhead, 1 First person), and
  it travels as `session.look` / `choice.look`.
- When a shuffleboard game starts on the iPad that owns the tuning (one iPad, or the host of two),
  `launchGame()` in `main.js` sets `tuning.view3d` from `session.look` and saves it before the table is
  built, so the first `cfg` already carries it. A guest never applies it: it takes the view from the
  host's `cfg`, as before.
- A view changed in the in-game menu (or by the host's `cfg` on a guest) is written back to
  `settings.looks.shuffleboard` by `rememberLook()`, so the set-up row shows it next time.
