// Recorded sounds for the games. The owner picked them by ear on 2026-12-24; sounds/SOURCES.md says
// where each one comes from. A game's sound engine makes one player and asks it first:
//
//   const rec = createRecordings(audio, { thump: { src: 'skee/thump', takes: 4, gain: 0.649 } });
//   if (!rec.play('thump', { share: 0.8 })) computedThump();
//   if (rec.roll('roll', { share, hz })) dropComputedRoll(); else computedRoll();     // every frame
//
// Both say no until the file is loaded (and always in node, which has no decoder), so the engine's own
// computed sound stands in: a sound may be the old one, but never missing.
//
// The table: `src` is the file under sounds/ without `.flac` (games may share one); with `takes: 4` the
// files are thump-1 to thump-4, which come in a shuffled turn, never the same twice running. `gain` is
// the loudness the owner heard it at, `share` what this hit is worth of it (1 = that loudness). `bend`
// is how far the pitch may wander from one play to the next (0.02 = 2 % either way). `start` is where a
// roll begins in its recording, seconds; left out, anywhere, so no two rolls are the same.
//
// It plays into the shell's own output, past any compressor of the engine's, because that is how the
// gains were measured. Nothing here throws. Pure ES module, nothing happens at import time.

const BASE = new URL('./sounds/', import.meta.url);
const MAX_VOICES = 30; // recordings sounding at once, per player
const UNFED_MS = 140; // a roll nobody has called for this long goes quiet by itself
const IDLE_MS = 400; // and a quiet one is taken down after this
const BEND = 0.02;

const num = (x, d) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// ---- the files: fetched and decoded once per page, whichever game asks -------------------------------

const files = new Map(); // src -> { buffer, done }
let decoder; // undefined: not tried yet; null: there is none

function getDecoder() {
  if (decoder === undefined) {
    decoder = null;
    const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    try {
      // An offline one, so files are ready before the first tap opens the sound.
      if (Offline) decoder = new Offline(1, 1, 48000);
    } catch {
      // no decoder: the computed sounds stay
    }
  }
  return decoder;
}

function load(src) {
  let f = files.get(src);
  if (f) return f;
  f = { buffer: null, done: null };
  files.set(src, f);
  f.done = fetch(new URL(`${src}.flac`, BASE))
    .then((res) => {
      if (!res.ok) throw new Error(String(res.status));
      return res.arrayBuffer();
    })
    .then(
      (bytes) =>
        new Promise((ok, no) => {
          const p = decoder.decodeAudioData(bytes, ok, no);
          if (p && p.catch) p.catch(no);
        }),
    )
    .then(
      (buffer) => {
        f.buffer = buffer;
      },
      (err) => {
        files.delete(src); // the next game that starts may ask again
        console.warn(`Recording ${src} did not load: ${err && err.message}`);
      },
    );
  return f;
}

/** A value between two, by equal ratios: slope(9000, 1200, 0) = 9000, (…, 1) = 1200. For a lowpass. */
export const slope = (from, to, u) => from * Math.pow(to / from, clamp(num(u, 0), 0, 1));

export function createRecordings(audio, table) {
  const sounds = {}; // name -> { gain, bend, files, order, last }
  const live = new Set(); // one-shots sounding, or about to
  const waits = new Set(); // asked for before their file came
  const rolls = new Map(); // name -> the one loop of that name
  let watch = null;
  let over = false;

  const canLoad = !!getDecoder() && typeof fetch === 'function';
  for (const [name, s] of Object.entries(table)) {
    const list = s.takes ? Array.from({ length: s.takes }, (_, i) => `${s.src}-${i + 1}`) : [s.src];
    sounds[name] = { gain: s.gain, bend: num(s.bend, BEND), start: s.start, files: canLoad ? list.map(load) : [], order: [], last: -1 };
  }

  const output = () => {
    if (over) return null;
    const o = audio && audio.output;
    return o && o.ctx && o.out ? o : null;
  };

  function nextTake(s) {
    for (let round = 0; round < 2; round++) {
      while (s.order.length) {
        const i = s.order.shift();
        if (!s.files[i].buffer) continue;
        s.last = i;
        return s.files[i].buffer;
      }
      const n = s.files.length;
      s.order = s.files.map((_, i) => i);
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [s.order[i], s.order[j]] = [s.order[j], s.order[i]];
      }
      if (n > 1 && s.order[0] === s.last) s.order.push(s.order.shift());
    }
    return null;
  }

  function drop(v) {
    if (!live.delete(v)) return;
    try {
      v.src.disconnect();
      for (const n of v.nodes) n.disconnect();
    } catch {
      // already gone
    }
  }

  function stopVoice(v, secs) {
    if (!live.has(v)) return;
    try {
      const t = v.ctx.currentTime;
      if (v.t >= t) {
        v.src.stop(); // it has not begun: it never will
        drop(v);
        return;
      }
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setTargetAtTime(0, t, Math.max(0.002, secs / 3));
      v.src.stop(t + secs * 1.5);
    } catch {
      drop(v);
    }
  }

  const SPENT = { t: 0, end: 0, stop() {} }; // answered, and nothing to hear

  /**
   * Play a sound once; null when it cannot (then the engine plays its computed one).
   *   share  its loudness, of the picked one's (1)      out    where to (the shell's output)
   *   t, at  when: a context time, and seconds more      rate   pitch (1)
   *   from, secs   only a piece of it, seconds           pan    -1 to 1
   *   rise, fade   how long it takes to come and to go   fall   the loudness left at its end (1 = all)
   *   lp     lowpass, Hz; 0: none. Left out, a softer hit is a little duller, as a real one is.
   *   bright [Hz, Hz]: a lowpass that slides from one to the other, for a roll that goes away
   *   wait, or   not loaded yet: play it if it comes within `wait` seconds, else call `or`
   * Returns { t, end, stop(secs) }, t and end in context time.
   */
  function play(name, o = {}) {
    try {
      const s = sounds[name];
      const to = output();
      if (!s || !to) return null;
      const buffer = nextTake(s);
      if (!buffer) return o.wait && s.files.length ? later(s, name, o) : null;
      if (live.size >= MAX_VOICES || audio.enabled === false) return SPENT;
      const { ctx } = to;
      const share = clamp(num(o.share, 1), 0, 4);
      const level = s.gain * share;
      const rate = clamp(num(o.rate, 1) * (1 + (Math.random() * 2 - 1) * s.bend), 0.25, 4);
      const from = clamp(num(o.from, 0), 0, buffer.duration);
      const secs = Math.min(num(o.secs, Infinity), buffer.duration - from); // of the recording
      const t = Math.max(ctx.currentTime, num(o.t, 0)) + Math.max(0, num(o.at, 0));
      const end = t + secs / rate;

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      const g = ctx.createGain();
      const v = { ctx, src, g, t, nodes: [g] };
      let node = src;
      const hz = o.bright ? o.bright[0] : o.lp === undefined ? (share < 0.9 ? 3000 * Math.pow(6, share) : 0) : num(o.lp, 0);
      if (hz > 0 && hz < 20000) {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = 0.5;
        lp.frequency.setValueAtTime(Math.max(60, hz), t);
        if (o.bright) lp.frequency.exponentialRampToValueAtTime(Math.max(60, o.bright[1]), end);
        node.connect(lp);
        node = lp;
        v.nodes.push(lp);
      }
      node.connect(g);
      node = g;
      if (o.pan && typeof ctx.createStereoPanner === 'function') {
        const p = ctx.createStereoPanner();
        p.pan.value = clamp(o.pan, -1, 1);
        node.connect(p);
        node = p;
        v.nodes.push(p);
      }
      node.connect(o.out || to.out);

      const rise = clamp(num(o.rise, from > 0 ? 0.003 : 0), 0, (end - t) * 0.5); // begun in the middle: no click
      g.gain.setValueAtTime(rise > 0 ? 0 : level, t);
      if (rise > 0) g.gain.linearRampToValueAtTime(level, t + rise);
      const cut = from + secs < buffer.duration - 0.001;
      if (cut || o.fall !== undefined) {
        const fade = Math.min(num(o.fade, 0.03), (end - t) * 0.5);
        if (o.fall === undefined) g.gain.setValueAtTime(level, end - fade);
        else g.gain.linearRampToValueAtTime(level * clamp(num(o.fall, 1), 0, 1), end - fade);
        g.gain.linearRampToValueAtTime(0, end);
      }
      live.add(v);
      src.onended = () => drop(v);
      src.start(t, from);
      if (cut) src.stop(end + 0.01);
      return { t, end, stop: (fadeSecs = 0.03) => stopVoice(v, fadeSecs) };
    } catch {
      return null;
    }
  }

  // The file is still on its way: hold the sound for a moment.
  function later(s, name, o) {
    const w = { timer: null };
    const end = () => {
      if (!waits.delete(w)) return;
      clearTimeout(w.timer);
      if (!play(name, { ...o, wait: 0 }) && o.or) o.or();
    };
    waits.add(w);
    w.timer = setTimeout(end, o.wait * 1000);
    Promise.all(s.files.map((f) => f.done)).then(end);
    const { currentTime } = audio.output.ctx;
    return { t: currentTime, end: currentTime + o.wait, stop: () => waits.delete(w) };
  }

  // ---- loops ---------------------------------------------------------------------------------------

  function endRoll(name, v) {
    rolls.delete(name);
    try {
      const t = v.ctx.currentTime;
      v.g.gain.setTargetAtTime(0, t, 0.004);
      v.src.stop(t + 0.03);
    } catch {
      // already stopped
    }
    if (!rolls.size && watch) {
      clearInterval(watch);
      watch = null;
    }
  }

  function watchRolls() {
    const now = Date.now();
    for (const [name, v] of rolls) {
      if (v.on && now - v.fed > UNFED_MS) hush(v);
      if (!v.on && now - v.fed > UNFED_MS + IDLE_MS) endRoll(name, v);
    }
  }

  function hush(v) {
    v.on = false;
    v.g.gain.setTargetAtTime(0, v.ctx.currentTime, 0.04);
  }

  /**
   * A sound that lasts: call it every frame with how loud (`share`, 0 = none) and how bright (`hz`, a
   * lowpass) it is now; `rate` its pitch. It eases to each new value, and dies away by itself when the
   * calls stop. True when the recording is the one in charge.
   */
  function roll(name, { share = 0, hz = 20000, rate = 1, out } = {}) {
    try {
      const s = sounds[name];
      const to = output();
      const buffer = s && s.files.length ? s.files[0].buffer : null;
      if (!to || !buffer) return false;
      const { ctx } = to;
      const level = clamp(num(share, 0), 0, 4);
      let v = rolls.get(name);
      if (v && v.ctx !== ctx) {
        endRoll(name, v);
        v = null;
      }
      if (level < 0.001) {
        if (v && v.on) hush(v);
        return true;
      }
      const t = ctx.currentTime;
      const freq = clamp(num(hz, 20000), 60, 20000);
      if (!v) {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.Q.value = 0.5;
        f.frequency.value = freq;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(f);
        f.connect(g);
        g.connect(out || to.out);
        src.onended = () => {
          src.disconnect();
          f.disconnect();
          g.disconnect();
        };
        src.start(t, num(s.start, Math.random() * buffer.duration));
        v = { ctx, src, f, g, on: true, fed: 0 };
        rolls.set(name, v);
        if (!watch) {
          watch = setInterval(watchRolls, 60);
          if (watch.unref) watch.unref(); // node: do not keep a test alive
        }
      }
      v.on = true;
      v.fed = Date.now();
      v.g.gain.setTargetAtTime(s.gain * level, t, 0.035);
      v.f.frequency.setTargetAtTime(freq, t, 0.05);
      v.src.playbackRate.setTargetAtTime(clamp(num(rate, 1), 0.25, 4), t, 0.08);
      return true;
    } catch {
      return false;
    }
  }

  /** Everything stops now (a pause, a new match). */
  function quiet() {
    for (const w of waits) clearTimeout(w.timer);
    waits.clear();
    for (const v of [...live]) stopVoice(v, 0.02);
    for (const [name, v] of [...rolls]) endRoll(name, v);
  }

  return {
    play,
    roll,
    quiet,
    /** Loaded, so that `play` will play it. */
    has: (name) => !!sounds[name] && sounds[name].files.some((f) => f.buffer),
    /** Every file has loaded, or failed. */
    ready: Promise.all(Object.values(sounds).flatMap((s) => s.files.map((f) => f.done))),
    dispose() {
      quiet();
      over = true;
    },
  };
}
