// Rec Room: the screen stays on while a table is open. The player who is waiting does not touch
// their iPad, so without this it dims and locks in the middle of a game.
//
// The Screen Wake Lock API does it where the browser has one (Safari from iOS 16.4; inside a Home
// Screen app only from iOS 18.4). The system takes the lock back whenever the page is hidden and
// may refuse it (Low Power Mode), so it is asked for again when the page is shown, at every touch,
// and when it is lost. Where there is no such API, or a Home Screen app refuses it, a tiny silent
// video plays in a loop instead, started from a touch: an iPad stays awake while a video plays.
// The video is the old way and has a cost: it takes the iPad's sound output, so music playing from
// another app stops. It is only used where the API cannot be.
//
// No DOM is touched until hold() is called. Nothing here was checked on a real iPad.

// The loop itself: ten seconds of a black 16 x 16 picture with a silent sound track (an iPad only
// stays awake for a video that has sound). It is inside this file so that it needs no request of
// its own: it plays offline, and a video element's byte-range requests never meet the service worker.
const SILENT_LOOP =
  'data:video/mp4;base64,' +
  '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' +
  'AAALVwAAC3AAAAuFAAALngAAC7cAAAvQAAAL6QAADAIAAAwbAAAMNAAADE0AAAAac2dwZAEAAAByb2xsAAAAAgAAAAH//wAAABxzYmdwAAAAAHJvbGwAAAAB' +
  'AAAAUAAAAAEAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEA' +
  'AAAATGF2ZjYzLjEuMTAxAAAACGZyZWUAAASKbWRhdNwATGF2YzYzLjEuMTAxAAIwQA4AAAJwBgX//2zcRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY1' +
  'IHIzMjIyIGIzNTYwNWEgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDI1IC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2' +
  'NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MCByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgxOjB4MTExIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9y' +
  'ZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0wIGNxbT0wIGRlYWR6b25lPTIxLDExIGZh' +
  'c3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0' +
  'ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTAgd2VpZ2h0cD0wIGtleWludD0yNTAga2V5aW50' +
  'X21pbj0yIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9NDAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBt' +
  'aW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAADmWIhAV///8PRQABQt+AARggBwEYIAcBGCAHARggBwAAAAZBmjgK' +
  '+oABGCAHARggBwEYIAcBGCAHAAAABkGaVAK+oAEYIAcBGCAHARggBwEYIAcAAAAFQZpgFfUBGCAHARggBwEYIAcBGCAHAAAABUGagBX1ARggBwEYIAcBGCAH' +
  'ARggBwAAAAVBmqAV9QEYIAcBGCAHARggBwEYIAcAAAAFQZrAFfUBGCAHARggBwEYIAcBGCAHAAAABUGa4BX1ARggBwEYIAcBGCAHARggBwAAAAVBmwAV9QEY' +
  'IAcBGCAHARggBwEYIAcAAAAFQZsgFfUBGCAHARggBwEYIAcBGCAHAAAABUGbQBX1ARggBwEYIAcBGCAHAAAABUGbYBX1ARggBwEYIAcBGCAHARggBwAAAAVB' +
  'm4AV9QEYIAcBGCAHARggBwEYIAcAAAAFQZugFfUBGCAHARggBwEYIAcBGCAHAAAABUGbwBX1ARggBwEYIAcBGCAHARggBwAAAAVBm+AV9QEYIAcBGCAHARgg' +
  'BwEYIAcAAAAFQZoAFPUBGCAHARggBwEYIAcBGCAHAAAABUGaIBT1ARggBwEYIAcBGCAHARggBwAAAAVBmkAU9QEYIAcBGCAHARggBwEYIAcAAAAFQZpgEvUB' +
  'GCAHARggBwEYIAcBGCAH';

/**
 * @param {object} [o]
 * @param {string} [o.videoUrl] the silent loop for browsers without the API (default: the one in this file; '' for no video)
 * @param {(state: string) => void} [o.onChange] told when the state changes
 * @returns {{ hold: () => void, release: () => void, state: string }}
 *   state: 'off' (not wanted), 'lock' (the system's lock is held), 'video' (the loop is playing),
 *   'asking' (wanted, not held yet), 'refused' (the system said no), 'touch' (the loop waits for a
 *   touch to start), 'none' (nothing this browser offers can keep the screen on)
 */
export function createWake({ videoUrl = SILENT_LOOP, onChange } = {}) {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const doc = typeof document !== 'undefined' ? document : null;
  const hasApi = !!(nav && nav.wakeLock && typeof nav.wakeLock.request === 'function');
  let wanted = false;
  let sentinel = null;
  let pending = false;
  let refused = false; // the API said no the last time it was asked
  let lastAsk = 0;
  let video = null;
  let videoOn = false;
  let bound = false;
  let last = 'off';

  const visible = () => !doc || doc.visibilityState === 'visible';
  const standalone = () => !!(nav && nav.standalone === true) || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
  /** The loop stands in only where the lock cannot be had: no API, or a Home Screen app that is refused it. */
  const needVideo = () => wanted && !sentinel && !!videoUrl && !!doc && (!hasApi || (refused && standalone()));

  function state() {
    if (!wanted) return 'off';
    if (sentinel) return 'lock';
    if (videoOn) return 'video';
    if (needVideo()) return 'touch';
    if (!hasApi) return 'none';
    return refused ? 'refused' : 'asking';
  }

  function tell() {
    const now = state();
    if (now === last) return;
    last = now;
    if (typeof onChange !== 'function') return;
    try {
      onChange(now);
    } catch (err) {
      console.error(err);
    }
  }

  async function ask() {
    if (!wanted || sentinel || pending || !hasApi || !visible()) return;
    pending = true;
    lastAsk = Date.now();
    try {
      const lock = await nav.wakeLock.request('screen');
      pending = false;
      if (!wanted) {
        lock.release().catch(() => {});
        return;
      }
      sentinel = lock;
      refused = false;
      stopVideo();
      lock.addEventListener('release', () => {
        if (sentinel === lock) sentinel = null;
        tell();
        // The system let go (the page was hidden, or it changed its mind). Ask again when the page
        // is in front, but never in a tight loop if it keeps letting go.
        if (wanted && visible()) setTimeout(ask, Math.max(250, 2000 - (Date.now() - lastAsk)));
      });
    } catch {
      // Not allowed right now (Low Power Mode, or a Home Screen app on an older iPadOS).
      pending = false;
      refused = true;
    }
    tell();
  }

  function startVideo() {
    if (!needVideo() || videoOn) return;
    if (!video) {
      video = doc.createElement('video');
      video.setAttribute('playsinline', '');
      video.setAttribute('title', 'Rec Room');
      video.setAttribute('aria-hidden', 'true');
      video.disableRemotePlayback = true;
      video.loop = true;
      video.src = videoUrl;
      video.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:-1;';
      (doc.body || doc.documentElement).appendChild(video);
    }
    const p = video.play();
    if (p && typeof p.then === 'function') {
      p.then(
        () => {
          videoOn = wanted && !sentinel;
          if (!videoOn) video.pause();
          tell();
        },
        () => {
          /* not inside a touch, or the file would not play: tried again at the next touch */
        },
      );
    }
  }

  function stopVideo() {
    videoOn = false;
    if (video) {
      try {
        video.pause();
      } catch {
        /* never started */
      }
    }
  }

  /** A touch: the moment a refused lock may be given after all, and the only moment a video may start. */
  function onTouch() {
    if (!wanted || sentinel || videoOn) return;
    ask();
    startVideo();
  }

  function onVisible() {
    if (!wanted || !visible()) return;
    ask();
    // A loop that was playing was paused by the system while the page was hidden.
    if (video && needVideo()) {
      videoOn = false;
      startVideo();
    }
    tell();
  }

  function bind() {
    if (bound || !doc) return;
    bound = true;
    doc.addEventListener('visibilitychange', onVisible);
    doc.addEventListener('pointerdown', onTouch, true);
    doc.addEventListener('touchend', onTouch, true);
  }

  return {
    /** Keep the screen on from now until release(). Safe to call again and again. */
    hold() {
      wanted = true;
      bind();
      ask();
      tell();
    },
    release() {
      wanted = false;
      refused = false;
      const lock = sentinel;
      sentinel = null;
      if (lock) lock.release().catch(() => {});
      stopVideo();
      tell();
    },
    get state() {
      return state();
    },
  };
}
