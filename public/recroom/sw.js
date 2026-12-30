// Rec Room's service worker: lets the room open from the Home Screen with no
// network, and keeps a copy of every file the room has loaded.
//
// Network first, always. Every request goes to the network with
// cache: 'no-cache' (revalidate, so a host's ten-minute HTTP cache can't pair
// an old file with a new one); the answer is stored and returned. A failed
// fetch is tried once more as the plain request; only when that fails too does
// the stored copy answer. So online the room is always
// the latest deploy, and a developer's tab is never served a stale file.
//
// A host that answers with a server error (a 503 in the minute after a deploy,
// say) is asked once more after a short wait, and if it still fails the stored
// copy answers. One missing module stops main.js from running at all, so a
// slightly old file beats a dead page; load-guard.js covers what is left.
//
// What gets stored: same-origin GETs that answer 200, which includes the
// shared files Rec Room loads from the folder above (../transport.js,
// ../vendor/*). Pages under dev/ are passed straight through and not stored.
// Every game module is a static import of main.js, so one online visit
// stores the whole room. What is loaded on demand, shuffleboard's first-person
// view and its Cosmic scene, Darts' Cosmic sky, Air Hockey (its runner, the core it imports and its scenes), Ping
// Pong and Foosball (each its runner and everything it imports), is
// listed in CORE for the same reason.
// The set-up screen's pictures (setup-art/) are listed too: a picture row only
// asks for the pictures of the game on screen, so one visit would not store them all.
// So are the recorded sounds (sounds/), by a list of their own, sounds/files.json: a game only
// asks for the ones it plays.
//
// Two iPads still need the internet to find each other (the relays); one-iPad
// play works offline.

const CACHE = 'recroom-v1';
const CORE = [
  './',
  'index.html',
  'style.css',
  'hud.css',
  'start.css',
  'setup.css',
  'menu.css',
  'main.js',
  'recordings.js',
  'start.js',
  'start-boot.js',
  'load-guard.js',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/favicon-32.png',
  'setup-art/ah-arcade.jpg',
  'setup-art/ah-cosmic.jpg',
  'setup-art/ah-retro.jpg',
  'setup-art/bowl-cosmic.jpg',
  'setup-art/bowl-fifties.jpg',
  'setup-art/bowl-seventies.jpg',
  'setup-art/darts-arcade.jpg',
  'setup-art/darts-cosmic.jpg',
  'setup-art/darts-pub.jpg',
  'setup-art/fb-arcade.jpg',
  'setup-art/fb-cosmic.jpg',
  'setup-art/fb-retro.jpg',
  'setup-art/hoops-classic.jpg',
  'setup-art/hoops-cosmic.jpg',
  'setup-art/hoops-retro.jpg',
  'setup-art/scene-corn-backyard.jpg',
  'setup-art/scene-corn-beach.jpg',
  'setup-art/scene-corn-cosmic.jpg',
  'setup-art/shuffle-classic.jpg',
  'setup-art/shuffle-cosmic.jpg',
  'setup-art/skee-classic.jpg',
  'setup-art/skee-cosmic.jpg',
  'setup-art/shuffle-fp.jpg',
  'setup-art/shuffle-overhead.jpg',
  'setup-art/tt-arcade.jpg',
  'setup-art/tt-cosmic.jpg',
  'setup-art/tt-retro.jpg',
  'setup-art/view-bowl-fp.jpg',
  'setup-art/view-bowl-over.jpg',
  'setup-art/view-corn-far.jpg',
  'setup-art/view-corn-near.jpg',
  'setup-art/view-darts-fp.jpg',
  'setup-art/view-darts-over.jpg',
  'setup-art/view-fb-above.jpg',
  'setup-art/view-fb-behind.jpg',
  'setup-art/view-hoops-close.jpg',
  'setup-art/view-hoops-fp.jpg',
  'setup-art/view-skee-fp.jpg',
  'setup-art/view-skee-over.jpg',
  'setup-art/view-tt-above.jpg',
  'setup-art/view-tt-behind.jpg',
  'games/shuffleboard/view3d.js',
  'games/shuffleboard/camera3d.js',
  'games/shuffleboard/cosmic-table.js',
  'games/shuffleboard/cosmic-3d.js',
  'games/shuffleboard/cosmic-sky.js',
  'games/shuffleboard/cosmic-fx.js',
  'games/darts/cosmic.js',
  'games/alley/cosmic.js',
  'games/alley/cosmic-sky.js',
  'games/alley/cosmic-balls.js',
  'games/alley/cosmic-machine.js',
  'games/alley/cosmic-fx.js',
  'games/alley/cosmic-front.js',
  'games/skee3d/cosmic-view.js',
  'games/skee3d/cosmic-glsl.js',
  'games/skee3d/cosmic-art.js',
  'games/skee3d/cosmic-sky.js',
  'games/skee3d/cosmic-balls.js',
  'games/skee3d/cosmic-fx.js',
  'games/airhockey/play.js',
  'games/airhockey/result.js',
  'games/airhockey/core/audio.js',
  'games/airhockey/core/bot.js',
  'games/airhockey/core/fx.js',
  'games/airhockey/core/sim.js',
  'games/airhockey/core/twists-view.js',
  'games/airhockey/core/view.js',
  'games/airhockey/scenes/index.js',
  'games/airhockey/scenes/arcade.js',
  'games/airhockey/scenes/arcade-table.js',
  'games/airhockey/scenes/arcade-pieces.js',
  'games/airhockey/scenes/arcade-led.js',
  'games/airhockey/scenes/retro.js',
  'games/airhockey/scenes/retro-table.js',
  'games/airhockey/scenes/retro-pieces.js',
  'games/airhockey/scenes/retro-type.js',
  'games/airhockey/scenes/cosmic.js',
  'games/airhockey/scenes/cosmic-sky.js',
  'games/airhockey/scenes/bake.js',
  'games/airhockey/scenes/paint.js',
  'games/airhockey/scenes/mallet3d.js',
  'games/airhockey/scenes/mallet-shapes.js',
  'games/airhockey/scenes/mallet-glsl.js',
  'games/tabletennis/play.js',
  'games/tabletennis/court.js',
  'games/tabletennis/bot.js',
  'games/tabletennis/hud.js',
  'games/tabletennis/link.js',
  'games/tabletennis/result.js',
  'games/tabletennis/shot.js',
  'games/tabletennis/sim.js',
  'games/tabletennis/sounds.js',
  'games/tabletennis/tuning.js',
  'games/tabletennis/name.js',
  'games/tabletennis/view.js',
  'games/tabletennis/view-layout.js',
  'games/tabletennis/view-live.js',
  'games/tabletennis/view-score.js',
  'games/tabletennis/view-trace.js',
  'games/tabletennis/view-fx.js',
  'games/tabletennis/view-sky.js',
  'games/tabletennis/scene-arcade.js',
  'games/tabletennis/scene-retro.js',
  'games/tabletennis/scene-cosmic.js',
  'games/tabletennis/scene-parts.js',
  'gl/kit.js',
  'games/hoops/cosmic.js',
  'menu/tabletennis-mini.js',
  'games/foosball/name.js',
  'games/foosball/table.js',
  'games/foosball/sim.js',
  'games/foosball/bot.js',
  'games/foosball/tuning.js',
  'games/foosball/play.js',
  'games/foosball/link.js',
  'games/foosball/hands.js',
  'games/foosball/hud.js',
  'games/foosball/sounds.js',
  'games/foosball/result.js',
  'games/foosball/view.js',
  'games/foosball/view-fx.js',
  'games/foosball/view-layout.js',
  'games/foosball/view-live.js',
  'games/foosball/view-mesh.js',
  'games/foosball/view-score.js',
  'games/foosball/view-sky.js',
  'games/foosball/view-trace.js',
  'games/foosball/scene-arcade.js',
  'games/foosball/scene-retro.js',
  'games/foosball/scene-cosmic.js',
  'games/foosball/scene-parts.js',
  'games/hoops/tuning.js', // foosball
  'ticketlock.js', // foosball
  'tickets/fanfold.js', // foosball
  'tickets/payout.js', // foosball
  'menu/foosball-mini.js',
  '../transport.js',
  '../vendor/trystero.js',
  '../vendor/qrcode.js',
];

const scope = () => self.registration.scope;
const isDev = (url) => url.startsWith(new URL('dev/', scope()).href);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => {
      const keep = (rel) => {
        const url = new URL(rel, scope()).href;
        return fetch(url, { cache: 'reload' }).then((res) => (res.ok ? cache.put(url, res) : null));
      };
      const sounds = fetch(new URL('sounds/files.json', scope()).href, { cache: 'reload' })
        .then((res) => res.json())
        .then((list) => Promise.allSettled(list.map((file) => keep(`sounds/${file}`))));
      return Promise.allSettled([...CORE.map(keep), sounds]);
    }),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('recroom-') && k !== CACHE).map((k) => caches.delete(k))),
    ),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (isDev(req.url)) return;
  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  const key = req.mode === 'navigate' ? stripQuery(req.url) : req.url;
  const fresh =
    req.mode === 'navigate'
      ? new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })
      : new Request(req, { cache: 'no-cache' });
  const ask = () => fetch(fresh.clone()).catch(() => fetch(req.clone())); // one retry, as the browser would
  // The stored copy, and for a page the stored room.
  const stored = async () =>
    (await cache.match(key, { ignoreSearch: true })) ||
    (req.mode === 'navigate' ? await cache.match(new URL('./', scope()).href) : undefined);
  let res;
  try {
    res = await ask();
    if (hostFailed(res)) {
      await new Promise((done) => setTimeout(done, HOST_RETRY_MS));
      res = await ask();
    }
  } catch (err) {
    // Offline.
    const hit = await stored();
    if (hit) return hit;
    throw err;
  }
  if (hostFailed(res)) return (await stored()) || res;
  if (res.ok && res.type === 'basic') cache.put(key, res.clone());
  return res;
}

const HOST_RETRY_MS = 600;
const hostFailed = (res) => res.status >= 500 && res.status <= 599;

function stripQuery(href) {
  const u = new URL(href);
  u.search = '';
  u.hash = '';
  return u.href;
}
