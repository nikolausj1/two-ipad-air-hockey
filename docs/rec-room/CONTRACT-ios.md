# Rec Room for iOS: interface contract

Written by the lead on 2026-12-22. Workers build against this file and never edit it.
If something here is wrong or missing, say so in your report and work around it in your own files.

## 0. What is being built

Rec Room (the web game in `public/recroom/`) goes into a small Swift app for the App Store.
The game's files are copied into the app unchanged and shown in a `WKWebView`. Two iPads
(or two iPhones) running the app find each other and play over Apple's Network framework,
with no router and no internet. The web game keeps working in a browser exactly as today.

| Fact | Value |
|---|---|
| Store name | Rec Room: Games for Two iPads |
| Home Screen name | Rec Room |
| Bundle ID | `com.levelup.recroom` (registered) |
| Team | in `ios/Local.xcconfig`, which git ignores (this repo is public) |
| Oldest system | iOS / iPadOS 17.0 |
| Devices | iPhone and iPad |
| Project tool | XcodeGen (`ios/project.yml`); the `.xcodeproj` is never committed |
| Bonjour service | `_recroom._tcp` |
| Link protocol version | `1` |

There is **no iOS simulator runtime on this Mac** and no room to add one. The app is checked
as a **Mac Catalyst** build on this Mac, and compiled (not run) for `generic/platform=iOS`.

## 1. Who owns which files

| Package | Owner | Files (nobody else writes these) |
|---|---|---|
| Lead | lead | this file, `ios/Sources/App/WebBridge.swift`, every existing file under `public/` (`lobby.js`, `main.js`, `index.html`, `transport.js`, ...) |
| A: app shell | worker A | everything else under `ios/` except `ios/Sources/Link/`, `ios/Tests/LinkSmoke/`, `ios/tools/test-link.sh` |
| B: local link | worker B | `ios/Sources/Link/LocalLink.swift`, `ios/Sources/Link/LinkBridge.swift`, `ios/Tests/LinkSmoke/main.swift`, `ios/tools/test-link.sh` |
| C: JS transport | worker C | `public/recroom/native-transport.js`, `public/recroom/dev/native-link-fake.js`, `tools/recroom-native-transport-test.mjs` |

Rules for every worker:
- Do not commit, stage, push, or touch git state. Do not edit files you do not own.
- Only worker A runs `xcodebuild`. Nobody uses simulators. Nobody installs on a device.
- Do not start background processes that outlive you. Stop anything you start, by pid.
- Temp files go in your own folder `/tmp/recroom-<A|B|C>/`, never bare `/tmp/x`.
- zsh is the shell: never name a variable `path`; there is no `timeout` command.
- In your report, mark each claim VERIFIED (you ran it and saw it) or INFERRED.

## 2. The app's web bundle (package A makes it, everyone relies on it)

Inside the built app: `<App>.app/web/` holds

```
web/recroom/**        copy of public/recroom/ WITHOUT dev/ and without *.patch
web/transport.js      copy of public/transport.js
web/vendor/**         copy of public/vendor/
```

The page is loaded from `recroom-app://local/recroom/index.html` through a `WKURLSchemeHandler`.
Relative imports such as `../transport.js` must resolve, so the layout above is fixed.
The copy is made at build time from `public/` (one source of truth, nothing duplicated in git).

At document start, before any page script, the shell defines:

```js
window.RecRoomNative = {
  platform: 'ios',
  app: '1.0',            // CFBundleShortVersionString
  build: '1',            // CFBundleVersion
  idiom: 'pad' | 'phone' | 'mac',   // 'mac' = the Catalyst test build
  model: 'iPad13,18',    // hw.machine; on Catalyst whatever the Mac reports
  link: true,            // the local link bridge of section 3 is present
};
```

## 3. The link bridge (packages B and C meet here)

One game session is two devices: a **host** and a **guest**. JS owns codes, the session
counter, heartbeats and the public transport API. Native owns discovery, the socket and reconnects.

### 3.1 JS to native

`window.webkit.messageHandlers.recroomLink.postMessage(op)` where `op` is one plain object:

| op | Fields | Meaning |
|---|---|---|
| `host` | `sid` number, `code` string, `v` number | Open a table: listen, advertise `code`. Ends any earlier session. |
| `join` | `sid` number, `code` string, `v` number | Find the table advertising `code` and connect to it. Ends any earlier session. |
| `leave` | | End the session. No more events for it. Idempotent. |
| `send` | `d` string, `drop` boolean (optional) | Send text `d` to the peer. `drop: true` marks a frame that may be thrown away when sends are backed up (more than 8 not yet handed to the network). |
| `announce` | `info` object or `null` | Extra fields to advertise with the hosted table (flat object; values string, number or boolean). `null` clears them. Allowed before or after `host`. |
| `watch` | `on` boolean | Start or stop reporting nearby tables. |
| `settings` | | Open this app's page in the Settings app. |

`sid` is a counter JS increases for every `host` or `join`. `code` is 4 letters, upper case. `v` is the link protocol version (section 3.4).

### 3.2 Native to JS

Native calls `window.__recroomLink(ev)` with one plain object. It must be delivered so that
text from the other device can never run as script: use `callAsyncJavaScript` with the
event passed as an **argument**, never spliced into source text.

| ev | Fields | Meaning |
|---|---|---|
| `hosted` | `sid`, `code` | The table is open and advertised. |
| `joined` | `sid`, `code` | Guest only: connected to the host and the handshake passed. |
| `peer` | `sid`, `up` boolean | The other device's link came up or went down. After `joined`, and on the host when a guest's handshake passes, `peer up:true` follows. |
| `msg` | `sid`, `d` string | Text from the peer, exactly as it was sent. |
| `state` | `sid`, `s` | `'connecting'`, `'open'`, `'reconnecting'` or `'closed'`. |
| `error` | `sid` (when tied to a session), `during` `'host'|'join'|'watch'`, `code`, `m` | `code` is one of `no-table` (join found no such table within 8 s), `full` (the table has a live guest), `version` (the two apps differ), `denied` (Local Network permission is off), `failed` (anything else). `m` is a short sentence a player can read. After a session error the session is over. |
| `nearby` | `list` array | Every table currently advertised nearby, own table excluded: `{ code, since, ...announced fields }`. `since` is a number (ms since 1970 when hosting began). Announced fields come back with their original types where possible: `'1'/'0'` or `true/false` for booleans is NOT acceptable, send real booleans and numbers. One entry per code (the newest `since` wins). Sent on every change while watching, and `[]` when watching stops. |

Events for a `sid` that is no longer current are dropped by JS, but native should stop sending them.

### 3.3 Behaviour native must have

- Listener, browser and connections all use `includePeerToPeer = true`, so it works with no Wi-Fi network. TCP, `noDelay` on. Frames are a 4-byte big-endian length then UTF-8 text. Max frame 1 MiB; a bigger one closes the connection.
- The advertised TXT record carries `v`, `code`, `since` and the announced fields.
- Handshake: the guest's first frame is `{"t":"~hello","v":1,"code":"ABCD"}`; the host answers `{"t":"~welcome","v":1}` or `{"t":"~no","why":"full"|"version"|"code"}` and then closes. Frames starting with `~` never reach JS. Everything after the handshake is passed through untouched as `msg`.
- One guest per table. A new guest replaces the current one only when the current connection has received nothing for more than 3.5 s (JS sends a heartbeat every 2 s, so a live guest is never silent that long). Otherwise the newcomer gets `full`.
- The guest reconnects by itself when the link drops: look for the same code again, back off 0.5 s, 1 s, 2 s, then every 3 s; report `state: 'reconnecting'` and `peer up:false`, then `peer up:true` and `state: 'open'` when back. The host keeps listening throughout.
- When the app goes to the background and returns, rebuild whatever died (listener, browser, connection). Sessions lie about being connected after a lock, so trust the rebuild, not the old object.
- Stale adverts: a force-quit host stays in Bonjour's cache for minutes. When several services carry the same code prefer the newest `since`; if a connection to one fails, try the next and leave the failed one alone for 10 s.
- Never block the main thread on teardown; never crash on a sick network stack (build objects lazily, treat every start as fallible).
- No encryption in this version (game moves only). Leave a clearly marked place where TLS with a shared key could be added.

### 3.4 What JS does on top (package C)

`public/recroom/native-transport.js` exports:

```js
export const LINK_VERSION = 1;
/** True when the page runs inside the app and the bridge exists. */
export function nativeLinkAvailable() {}
/** Same options and the same returned object as createTransport() in ../transport.js, with kind 'native'. */
export function createNativeTransport(opts) {}
```

The returned object matches `createTransport()` exactly: `kind`, `host(code?) -> Promise<code>`,
`join(code) -> Promise<void>`, `leave()`, `close()`, `send(msg) -> boolean`, `watchNearby(on)`,
`announce(info|null)`, getters `state`, `code`, `rtt`, `peerPresent`, `reason`; callbacks
`onMessage`, `onPeer('joined'|'left'|'rejoined')`, `onState`, `onNearby(list)`. Read `makeCore`,
`publicApi`, `makeWs` and the `p2p` `api` object in `public/transport.js` for the exact behaviour
to copy (error objects with `.code`, `Cancelled` rejections, `silent` leave, `reason`, and so on).

- Game messages travel as `JSON.stringify(msg)` in `send.d`. Messages whose `t` is `'s'` or `'input'` are sent with `drop: true`.
- Heartbeat in JS: `{t:'_ping',c}` every 2 s while the peer is present, answered by `{t:'_pong',c}`; `rtt` is smoothed as in `makeCore.setRtt`. No traffic from the peer for 5 s means `onPeer('left')`; any traffic brings it back as `'rejoined'`. Messages whose `t` starts with `_` never reach `onMessage`.
- `join()` rejects with `{code:'no-table'}`, `{code:'full'}`, `{code:'version'}` or `{code:'denied'}` errors whose `message` is the event's `m`.
- More than one transport object may exist over a page's life, but only the newest drives the bridge: `window.__recroomLink` is installed once and routes to the live one.

### 3.5 The fake native side (package C, for browser tests)

`public/recroom/dev/native-link-fake.js` exports `installFakeNativeLink()`. It defines
`window.RecRoomNative` (with `idiom: 'pad'`, `model: 'fake'`) and
`window.webkit.messageHandlers.recroomLink`, and plays the native side of sections 3.1 to 3.3
between browser tabs of the same origin over a `BroadcastChannel`, so two tabs can host, find
each other with `watch`/`announce`, join, exchange messages, drop and reconnect. It also exports
a way to make the same thing in Node with an in-memory channel, for the test file.

## 4. Swift pieces (packages A and B meet here)

`ios/Sources/App/WebBridge.swift` is written by the lead and is the code contract:
package A's web view controller installs every bridge from `Bridges.make()`; package B's
`LinkBridge` conforms to `WebBridge`. Package A builds with the empty list; the lead adds
`LinkBridge()` when both packages are in.

`LocalLink.swift` uses only Foundation and Network (no UIKit, no WebKit), so it also compiles
on macOS with `swiftc` for the smoke test:

```swift
public protocol LocalLinkDelegate: AnyObject {
    /// One event of section 3.2, ready to hand to the page. Called on the main queue.
    func localLink(_ link: LocalLink, event: [String: Any])
}
public final class LocalLink {
    public weak var delegate: LocalLinkDelegate?
    public init()
    /// One op of section 3.1. Call on the main queue. Unknown ops are ignored.
    public func handle(_ op: [String: Any])
    public func appDidBecomeActive()
    public func appWillResignActive()
}
```

`LinkBridge` (name `recroomLink`) forwards script messages to `handle(_:)` and events to
`window.__recroomLink`, and does the `settings` op itself (it needs UIKit).

Package A's `project.yml` lists `Sources/App` only while the workers run; the lead adds
`Sources/Link`.

## 5. Package A's self-check (how the lead looks at the app without a simulator)

The Catalyst debug build accepts launch arguments:

- `-rrQuery "<query string>"`: appended to the start address (for example `device=ipad`).
- `-rrSelfCheck <folder>`: after the page has loaded and 6 more seconds have passed, write
  `<folder>/selfcheck.json` and a picture of the web view `<folder>/selfcheck.png`, then quit.
  The JSON holds at least: `url`, `title`, `isSecureContext`, `hasNative` (is `window.RecRoomNative`
  defined), `localStorageWorks` (write, read back, remove), `errors` (every `window.onerror` and
  `unhandledrejection` text since document start), `failedRequests` (paths the scheme handler
  could not serve), `homeVisible` (is `#way-duo` in the document and not hidden), `wakeLock`
  (did `navigator.wakeLock.request('screen')` resolve), `viewport` (`innerWidth` x `innerHeight`).
- `-rrEval "<javascript>"`: run before the self-check picture, 3 s after load (to tap through screens: `document.querySelector('#way-solo').click()`).

## 6. As built (2026-12-22, the lead's notes after joining the packages)

What exists: `ios/` (shell, link, tests, build script), `public/recroom/native-transport.js`,
`public/recroom/dev/native-link-fake.js`, `tools/recroom-native-transport-test.mjs`, and the
lobby wiring in `lobby.js`, `start.js`, `main.js` and `index.html`.

Checked on this Mac:
- `ios/tools/test-link.sh`: the Swift link alone, over real Bonjour (59 checks).
- `node tools/recroom-native-transport-test.mjs`: the page side against the fake (72 checks).
- Two browser tabs at `/recroom/?link=fake&device=ipad` pair with no code typed and start a game.
- Two copies of the Mac Catalyst build pair over the real link and start Air Hockey; one copy
  alone plays a one-device game. `ios/tools/build.sh ios` and a Release compile for iOS pass.

Never run: anything on an iPad or iPhone. Peer-to-peer Wi-Fi with no network, the Local Network
question and its "denied" path, lock and return, touch, sound and frame rate are all unproven.

Where the build differs from sections 1 to 5:
- **The bundle carries a small part of `dev/`.** `menu/room7.js` imports
  `dev/concepts-2/minis/core.js`, which loads `dev/concepts-2/minis/models/*.js`. Without them
  the room falls back to the old card list. The copy step lets exactly those files in. Moving
  them out of `dev/` would be cleaner and is not done.
- **`-rrWait <seconds>`** was added to the self-check, so two copies have time to pair before the picture.
- **The splash ("Stripes", picked 2026-12-22).** `SplashView` covers the web view from the first
  frame: three stripes sweep in, thin to lines and uncover the wordmark (Core Animation), and it
  rests there until the page has loaded. The controller then runs `SplashView.probe` in the page,
  which returns where Home's band is, and the wordmark, stripes and green travel to it and fade.
  No band (not Home, a failed load, Reduce Motion, a change of screen shape mid-landing) means a
  plain fade; after 8 s it leaves whatever happened. `-rrSplashShots <folder>` saves pictures of
  it playing. The design mock is `public/recroom/dev/splash-mock/` (option E).
- **TXT record:** announced fields travel as JSON in keys `i0`, `i1`, ...; an extra key `n` counts
  re-advertisements, so a host back from a lock can be told from its own stale advert.
- **A session error is followed by `state: 'closed'`.** The page side accepts either order.
- **`joined` counts as the peer being up** on the page side; the `peer up:true` that follows changes nothing.
- **The page's `sid` starts from the clock** (below 1e9), so a reloaded page cannot reuse a live one.
- **The heartbeat keeps going through a silence** while the bridge says the link is up; otherwise
  both sides would stop and never hear each other again.
- **Local Network permission off** ends the session whichever op reports it (`host`, `join` or
  `watch`), and the transport exposes `reasonCode` so the lobby can offer the Settings button.
- **`openAppSettings()`** is exported from `native-transport.js` for that button.
- **A guest's reconnect** tries a returning host's new advert at once, retries a `full` answer for
  12 s (its own dead link may still hold the seat), and drops a link after 5 s of unacknowledged data.
- **Device words:** inside the app `start.js` takes iPad or iPhone from `RecRoomNative.idiom`.
- **Test hook:** `?link=fake` in `main.js` installs the fake native side in a browser.
- **`pageWillLoad()`** is a new call on `WebBridge`: before every fresh page load, and when the
  page's process dies, the link gets `leave`, `announce null` and `watch off`, so an old page's
  table never stays advertised.
- **`recroomactive`** is a DOM event the link bridge sends when the app returns to the front. The
  lobby uses it (and `visibilitychange`) to look again after a visit to Settings.
- **The listener is rebuilt on return** when Bonjour never accepted its advert, not only after a
  long absence. The denied check waits 2.5 s, not 1 s, for the system's question to appear.
- **Refusal sentences:** `full` is "That table is full."; the lobby goes by `code`, not by the words.

Known gaps:
- `~hello` carries no guest identity, so a guest whose link died silently can wait a few seconds for its own seat.
- A host leaving on purpose looks like a drop to the guest until the page says `leave`.
- No `PrivacyInfo.xcprivacy` yet. No in-app purchase, no automatic seam, no haptics, no audio session choice.
- The link is not encrypted.
- Test-only code ships in the app: the `_testDrop` op and three small counters in `LocalLink.swift`.
- The fake's `deny()` on `host`/`join` sends the `error` without the `state: 'closed'` the real link adds.
- To try first on a fresh install: allow the Local Network question within 2 s, and after more than
  3 s; refuse it and use Open Settings; in each case the other device must then see the table.
