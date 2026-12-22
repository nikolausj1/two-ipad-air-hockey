# Rec Room backlog

Things the owner has asked for that are not being built yet. Newest first. Each item says what is
wanted, why, and what is already known, so it can be picked up without the conversation it came from.

## An announcer with a recorded voice (the owner, 2026-12-22)

**Wanted:** an announcer who calls the game out loud, in a male voice with a British accent, made
with ElevenLabs.

**Why:** the device's own computer voice read the scores in Darts and did not sound good. It was
removed on the same day; this replaces it with a real-sounding voice.

**Known so far:**

- The place for it exists. Darts still chooses what to say and when (a visit's total, the end of a
  leg, the end of a match) in `public/recroom/games/darts/play.js`, and hands each phrase to
  `sounds.say(text)` in `public/recroom/games/darts/sounds.js`, which plays nothing for now.
- The voice has to be audio files made ahead of time and shipped with the game. The app plays with
  no internet, so nothing can be generated while playing.
- Darts needs a fixed set of phrases: the numbers a visit can total, plus a few lines such as the
  end of a leg. List them from `play.js` before generating anything.
- The files join the app's bundle and the website's offline list (`public/recroom/sw.js`), so their
  total size matters.

**To decide when it is picked up:**

- Which ElevenLabs voice, and whether the plan in use allows the audio in an app sold on the App
  Store. Check the terms before the release.
- Darts only, or every game (Bowling's strikes, Skee Ball's scores, Air Hockey's goals).
- Whether it gets its own on and off switch, apart from Sound.
