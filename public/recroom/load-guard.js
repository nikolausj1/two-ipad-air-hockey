// Rec Room's loading guard: brings the page back when the games' code did not load.
//
// main.js imports every game, well over a hundred files. If one of them fails to arrive (a host
// that answers 503 for a moment after a deploy, a dropped connection), the browser runs none of
// them, and the start screen sits there with buttons that do nothing. This plain script is not
// part of that code, so it still runs. It watches main.js's script element and, when the load
// fails:
//   1. asks for main.js again after a moment, without leaving the page;
//   2. if that fails too, reloads the page, at most twice in a minute;
//   3. after that, says so on the start screen with a Try again button.
// It never touches a page that loaded.
(() => {
  const main = document.getElementById('main-module');
  if (!main) return;

  const KEY = 'recRoom.loadRetry'; // sessionStorage: { n, at }, the reloads this guard has made
  const MAX_RELOADS = 2;
  const WINDOW_MS = 60000;
  const AGAIN_MS = 1200;

  const reloadsSoFar = () => {
    try {
      const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      return v && Date.now() - v.at < WINDOW_MS ? v.n : 0;
    } catch {
      return 0;
    }
  };
  // False when the count cannot be kept (private mode): then the guard must not reload by
  // itself, or it could reload for ever.
  const noteReload = (n) => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ n, at: Date.now() }));
      return true;
    } catch {
      return false;
    }
  };
  const forget = () => {
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      /* nothing was kept */
    }
  };

  main.addEventListener('load', forget);
  main.addEventListener('error', () => {
    setTimeout(() => {
      import(main.src).then(forget, () => {
        const n = reloadsSoFar();
        if (n < MAX_RELOADS && noteReload(n + 1)) setTimeout(() => location.reload(), 500 * (n + 1));
        else tell();
      });
    }, AGAIN_MS);
  });

  function tell() {
    const box = document.getElementById('lobby-message');
    if (!box) return;
    box.textContent = 'Rec Room did not finish loading. Check the connection, then try again. ';
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'st-pill load-again';
    again.textContent = 'Try again';
    again.addEventListener('click', () => {
      forget();
      location.reload();
    });
    box.appendChild(again);
    box.classList.remove('hidden');
  }
})();
