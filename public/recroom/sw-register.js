// Registers Rec Room's service worker (sw.js): Home Screen launch and offline
// one-iPad play. Kept out of main.js so the games never depend on it.
//
// On a local dev server it stays off unless the address has ?sw=1, so a
// developer's tabs never run through it (and any earlier registration there is
// removed). On https it is always on.
(() => {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (local && !new URLSearchParams(location.search).has('sw')) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.scope === new URL('./', location.href).href && r.unregister()))
      .catch(() => {});
    return;
  }
  if (location.protocol !== 'https:' && !local) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('sw.js')
      .then((reg) => reg.update())
      .catch(() => {
        /* offline support is optional */
      });
  });
})();
