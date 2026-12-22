# Rec Room for iOS

A small Swift app that shows the web game in `../public/recroom/`, unchanged, from files inside
the app. Contract: `../docs/rec-room/CONTRACT-ios.md`.

## Build

Needs Xcode and XcodeGen (`brew install xcodegen`).

```sh
ios/tools/build.sh catalyst   # Mac Catalyst debug build, to run and check on this Mac
ios/tools/build.sh ios        # compile check for iPhone and iPad (unsigned)
```

The script generates `RecRoom.xcodeproj` from `project.yml` (never commit it), and prints the
path of the built app. To install on a device, open the generated project in Xcode.

The Apple team that signs device builds is read from `Local.xcconfig` (a line
`DEVELOPMENT_TEAM = <team id>`). Git ignores that file; the build script makes an empty one.

## Where the web files come from

A build phase copies them from `../public` into the app's `web/` folder, so there is one source
of truth: `recroom/` (without `dev/` and `*.patch`), `transport.js` and `vendor/`. The page is
served from `recroom-app://local/recroom/index.html`. `tools/make-icon.sh` remakes the app icon
from `public/recroom/icons/src/lockup.svg`.

## Launch arguments (debug builds)

Run the binary inside the app, for example
`RecRoom.app/Contents/MacOS/RecRoom -rrSelfCheck /tmp/check`.

| Argument | What it does |
|---|---|
| `-rrQuery "<query>"` | Added to the start address, for example `device=ipad`. |
| `-rrEval "<javascript>"` | Run 3 s after the page has loaded. |
| `-rrSelfCheck <folder>` | 6 s after load, write `selfcheck.json` and `selfcheck.png`, then quit (hard exit 34 s after that). |
| `-rrWait <seconds>` | Wait this long, not 6 s, before the self-check (two copies of the app need time to find each other). |
| `-rrSplashShots <folder>` | Save pictures of the whole screen, the splash included, at set moments after the splash starts (file names give the planned and the real moment in ms). |
| `-rrSize <w>x<h>` | Mac Catalyst window size in points (default 820x1180). |
