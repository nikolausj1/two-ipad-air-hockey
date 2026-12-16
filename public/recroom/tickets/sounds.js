// Ticket sounds: Web Audio only, synthesised, no sample files.
//
//   const sounds = createTicketSounds(audio);   // audio = the shell's createAudio()
//   sounds.ticket();  sounds.tear();  sounds.fold();  sounds.land(size01);
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound; the Sound
// toggle sits after `out`). While output is null every call is a silent no-op, and nothing here
// ever throws. `ticket` and `tear` are copies of the voices in games/alley/sounds.js; `fold`
// and `land` are new. Pure ES module, no DOM access.

const FLOOR = 0.0001;
const MAX_EVENTS = 12;
const MIN_GAP = 0.025;

function num(x, def) {
  return typeof x === 'number' && Number.isFinite(x) ? x : def;
}
function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}
function rand(a, b) {
  return a + Math.random() * (b - a);
}

export function createTicketSounds(audio) {
  let ctx = null;
  let out = null;
  let noiseBuf = null;
  let noiseCtx = null;
  const voiceEnds = [];
  const lastAt = {};

  function bind() {
    const o = audio && audio.output;
    if (!o || !o.ctx || !o.out) return false;
    if (o.ctx !== ctx) {
      ctx = o.ctx;
      voiceEnds.length = 0;
      noiseBuf = null;
    }
    out = o.out;
    if (!noiseBuf || noiseCtx !== ctx) {
      const len = Math.max(1, Math.floor(ctx.sampleRate || 44100));
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate || 44100);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      noiseCtx = ctx;
    }
    return true;
  }

  function guard(fn) {
    return (...args) => {
      try {
        if (!bind()) return;
        fn(...args);
      } catch {
        /* a sound must never break the game */
      }
    };
  }

  function disconnectAll(...nodes) {
    for (const n of nodes) {
      try {
        if (n) n.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  function gate(name) {
    const now = ctx.currentTime;
    if (name in lastAt && now - lastAt[name] < MIN_GAP && now >= lastAt[name]) return false;
    lastAt[name] = now;
    return true;
  }

  function claim(end) {
    const now = ctx.currentTime;
    for (let i = voiceEnds.length - 1; i >= 0; i--) if (voiceEnds[i] <= now) voiceEnds.splice(i, 1);
    if (voiceEnds.length >= MAX_EVENTS) return false;
    voiceEnds.push(end);
    return true;
  }

  function begin(name, len) {
    if (!gate(name)) return -1;
    const t = ctx.currentTime + 0.003;
    if (!claim(t + len)) {
      delete lastAt[name];
      return -1;
    }
    return t;
  }

  function env(g, t, attack, peak, dur) {
    const a = Math.max(0.0015, attack);
    const d = Math.max(a + 0.004, dur);
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(Math.max(FLOOR * 2, peak), t + a);
    g.gain.exponentialRampToValueAtTime(FLOOR, t + d);
    return d;
  }

  function finish(src, ...others) {
    src.onended = () => disconnectAll(src, ...others);
  }

  function tone(t, type, freq, dur, gain, opts) {
    const o = opts || {};
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t);
    if (o.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.endFreq), t + dur);
    const g = ctx.createGain();
    const d = env(g, t, o.attack || 0.003, gain, dur);
    let filt = null;
    if (o.lp) {
      filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = o.lp;
      osc.connect(filt);
      filt.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(out);
    osc.start(t);
    osc.stop(t + d + 0.03);
    finish(osc, g, filt);
    return t + d;
  }

  function noise(t, dur, type, freq, gain, opts) {
    const o = opts || {};
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(Math.max(20, freq), t);
    if (o.sweepTo) f.frequency.linearRampToValueAtTime(Math.max(20, o.sweepTo), t + dur);
    f.Q.value = o.q || 0.7;
    const g = ctx.createGain();
    const d = env(g, t, o.attack || 0.002, gain, dur);
    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(t, Math.random() * 0.4);
    src.stop(t + d + 0.03);
    finish(src, f, g);
    return t + d;
  }

  function noiseTrain(t, times, tickLen, type, freq, q, gains) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    let end = t;
    for (let i = 0; i < times.length; i++) {
      const a = t + times[i];
      g.gain.setValueAtTime(FLOOR, a);
      g.gain.linearRampToValueAtTime(Math.max(FLOOR * 2, gains[i]), a + 0.0015);
      g.gain.exponentialRampToValueAtTime(FLOOR, a + tickLen);
      end = a + tickLen;
    }
    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(t, Math.random() * 0.4);
    src.stop(end + 0.03);
    finish(src, f, g);
    return end;
  }

  // One ticket's worth of printer: a motor buzz and a rapid chatter of print-head ticks.
  function ticket() {
    const t = begin('ticket', 0.2);
    if (t < 0) return;
    const times = [];
    const gains = [];
    for (let i = 0; i < 7; i++) {
      times.push(i * 0.016 + rand(0, 0.004));
      gains.push(rand(0.1, 0.18));
    }
    noiseTrain(t, times, 0.008, 'bandpass', rand(2300, 3100), 2.5, gains);
    tone(t, 'sawtooth', 135, 0.13, 0.045, { attack: 0.01, lp: 520 });
    noise(t + 0.125, 0.01, 'highpass', 3400, 0.1);
  }

  // The perforation torn across: crackles bunching toward the end on a soft paper rasp, then
  // a low flap.
  function tear() {
    const t = begin('tear', 0.25);
    if (t < 0) return;
    const n = 10 + Math.floor(Math.random() * 5);
    const times = [[], [], []];
    const gains = [[], [], []];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const at = 0.14 * (1 - Math.pow(1 - u, 1.35)) + rand(0, 0.002);
      times[i % 3].push(at);
      gains[i % 3].push(rand(0.14, 0.55));
    }
    [
      [2600, 0.003],
      [3800, 0.0025],
      [5200, 0.0035],
    ].forEach(([f, len], j) => {
      if (times[j].length) noiseTrain(t, times[j], len, 'bandpass', f, 1.6, gains[j]);
    });
    noise(t, 0.13, 'bandpass', 2800, 0.16, { q: 0.45, attack: 0.012 });
    const tf = t + 0.135;
    tone(tf, 'sine', 300, 0.04, 0.2, { attack: 0.004, endFreq: 220 });
    noise(tf, 0.03, 'lowpass', 400, 0.1, { q: 0.7, attack: 0.004 });
  }

  // Paper concertina-folding: three to five quick flaps, each a short whoosh of mid noise
  // (a sweep up then settling) with a faint soft thup under it, spaced a little unevenly.
  function fold() {
    const flaps = 3 + Math.floor(Math.random() * 3);
    const t = begin('fold', 0.12 * flaps + 0.15);
    if (t < 0) return;
    let at = 0;
    for (let i = 0; i < flaps; i++) {
      const ta = t + at;
      const g = rand(0.1, 0.18) * (1 - i * 0.06);
      noise(ta, 0.07, 'bandpass', rand(1500, 2100), g, { q: 0.6, attack: 0.012, sweepTo: rand(2600, 3400) });
      noise(ta + 0.035, 0.045, 'bandpass', rand(900, 1300), g * 0.8, { q: 0.8, attack: 0.004 });
      tone(ta + 0.04, 'sine', rand(170, 230), 0.05, 0.05, { attack: 0.004, endFreq: 120 });
      at += rand(0.07, 0.1);
    }
  }

  // A soft papery thud, fuller for a bigger bundle: a low sine drop, a muffled noise pat and
  // a little rustle.
  function land(size01) {
    const s = clamp(num(size01, 0.3), 0, 1);
    const t = begin('land', 0.3);
    if (t < 0) return;
    tone(t, 'sine', 150 + 40 * (1 - s), 0.12 + 0.1 * s, 0.14 + 0.18 * s, { attack: 0.003, endFreq: 70 });
    noise(t, 0.05 + 0.04 * s, 'lowpass', 900 + 500 * s, 0.12 + 0.14 * s, { q: 0.7, attack: 0.002 });
    noise(t + 0.02, 0.06, 'bandpass', 2400, 0.04 + 0.04 * s, { q: 0.6, attack: 0.008 });
  }

  return {
    ticket: guard(ticket),
    tear: guard(tear),
    fold: guard(fold),
    land: guard(land),
  };
}
