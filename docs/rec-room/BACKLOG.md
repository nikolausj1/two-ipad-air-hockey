# Rec Room backlog

Things the owner has asked for that are not being built yet. Newest first. Each item says what is
wanted, why, and what is already known, so it can be picked up without the conversation it came from.

## A performance review of the app and the website (the owner, 2026-12-29)

**Wanted:** a review of how well Rec Room runs, and changes that make it run better, in both the
iOS app and the web version.

**Why:** it struggled on two of the three iPads that belong to the owner's nieces (the daughters of
his brother-in-law Jake).

**Known so far:**

- Of the three iPads, two had the app installed that day and one used the web version. The two
  with the app are both named "Jake's iPad": a 9th-generation iPad on iPadOS 26.5, and an iPad
  Air 2 (2014, 2 GB of memory) on iPadOS 15.8.8. The model of the third is not recorded.
- Which two struggled is not recorded, so it is not known whether the trouble was in the app, the
  web version, or both. Ask the owner which two, which games, and what it looked like (slow
  frames, a long load, a blank screen, the app closing).
- The Air 2 runs a special build. The app's minimum is iPadOS 17; that one was built with the
  minimum lowered to 15 and has never been seen running by anyone but the owner.
- Speed has only been measured on the Mac so far. No game has a frame-time measurement from a real
  iPad.
- The likely heavy parts are the real-time 3D views and the Cosmic scenes, whose skies move. The
  first switch to Cosmic in Skee Ball is already known to hitch.
- The app and the website run the same game code, so most gains reach both. The app adds its own
  web view; the website adds the download and the offline list (`public/recroom/sw.js`).

**To decide when it is picked up:**

- The oldest device the games must run well on. This also settles whether the App Store minimum
  stays at iPadOS 17.
- Whether slow devices get a lighter picture on their own (lower resolution, simpler skies), a
  switch in the settings, or both.
- What to measure first: frame time per game and scene on a real iPad, load time, and memory.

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
