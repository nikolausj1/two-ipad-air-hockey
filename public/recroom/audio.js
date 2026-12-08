// Rec Room sound: Web Audio only, synthesised, no sample files.
//
//   const audio = createAudio();
//   button.onclick = () => audio.unlock();   // must run inside a user gesture on iOS
//   audio.knock(0.6);  audio.slide(speed01);  audio.score(3);
//
// Warm, woody and physical (steel puck on waxed board, chalk on slate, vibraphone
// style bells), unlike Air Hockey's electronic sounds. Everything is a no-op until
// unlock() has produced a running AudioContext, and while sound is off. Nothing
// here ever throws. Pure ES module: no imports, no DOM access at import time.

const MAX_VOICES = 16; // concurrent sound events (each is a few nodes)
const MASTER_GAIN = 0.8;
const FLOOR = 0.0001; // never ramp an exponential to 0

function num(x, def) {
  return typeof x === 'number' && Number.isFinite(x) ? x : def;
}
function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}
function level01(x, def) {
  return clamp(num(x, def), 0, 1);
}

export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let enabled = true;
  let visHooked = false;
  let primed = false; // the silent buffer has played on a running context
  let lastError = null;
  const voiceEnds = []; // ctx end times of live sound events (voice cap)
  const live = new Set(); // started source nodes, so disabling can stop them
  const last = { knock: -1, fall: -1, short: -1 };

  // slide voice: one looping noise source for the life of the context
  let slideV = null; // { src, bp, g }
  let slideOn = false;
  let slideLastCall = 0; // Date.now() of last audible slide() call
  let slideTimer = null;

  const api = {
    unlock,
    setEnabled,
    shot: guard(shot),
    slide: slideEntry,
    knock: guard(knock),
    fall: guard(fall),
    short: guard(short),
    spin: guard(spin),
    score: guard(score),
    win: guard(win),
    lose: guard(lose),
    tap: guard(tap),
    onError: null,
  };
  Object.defineProperty(api, 'enabled', { get: () => enabled, enumerable: true });
  Object.defineProperty(api, 'state', { get: () => (ctx ? String(ctx.state) : 'none'), enumerable: true });
  Object.defineProperty(api, 'lastError', { get: () => lastError, enumerable: true });
  // For a game that brings its own sounds: the running context and the node to play into (after the
  // master gain's input, so the Sound toggle and the limiter apply). Null until unlock() has worked.
  Object.defineProperty(api, 'output', { get: () => (ctx && master && ctx.state === 'running' ? { ctx, out: master } : null) });

  function report(e) {
    lastError = e;
    try {
      if (typeof api.onError === 'function') api.onError(e);
    } catch {
      /* ignore */
    }
  }

  function ready() {
    return enabled && !!ctx && ctx.state === 'running';
  }

  function guard(fn) {
    return (...args) => {
      try {
        if (!ready()) return;
        fn(...args);
      } catch (e) {
        report(e);
      }
    };
  }

  // --- context lifecycle ----------------------------------------------------------

  function unlock() {
    try {
      // Called on every gesture: once output is known to be open, there is nothing to do.
      if (primed && ctx && ctx.state === 'running') return;
      if (!ctx) {
        const AC = typeof window !== 'undefined' && window && (window.AudioContext || window.webkitAudioContext);
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = enabled ? MASTER_GAIN : 0;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.knee.value = 14;
        comp.ratio.value = 5;
        comp.attack.value = 0.004;
        comp.release.value = 0.2;
        master.connect(comp);
        comp.connect(ctx.destination);
        // One second of white noise, reused by every noise voice.
        const len = Math.max(1, Math.floor(ctx.sampleRate));
        noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        if (ctx.addEventListener) {
          ctx.addEventListener('statechange', () => {
            // iOS sets 'interrupted' after a call or Siri; try to come back.
            if (ctx && (ctx.state === 'interrupted' || ctx.state === 'suspended')) safeResume();
          });
        }
      }
      if (!visHooked && typeof document !== 'undefined' && document && document.addEventListener) {
        visHooked = true;
        document.addEventListener('visibilitychange', () => {
          if (ctx && document.visibilityState !== 'hidden') safeResume();
        });
      }
      safeResume();
      // iOS: playing a silent buffer inside the gesture fully unlocks output.
      const wasRunning = ctx.state === 'running';
      const b = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.connect(ctx.destination);
      src.start(0);
      if (wasRunning) primed = true;
    } catch (e) {
      report(e);
    }
  }

  function safeResume() {
    try {
      if (ctx && ctx.state !== 'running' && ctx.resume) {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
    } catch {
      /* ignore */
    }
  }

  function setEnabled(on) {
    enabled = !!on;
    try {
      if (ctx && master) {
        const now = ctx.currentTime;
        master.gain.cancelScheduledValues(now);
        master.gain.setTargetAtTime(enabled ? MASTER_GAIN : 0, now, 0.015);
      }
      if (!enabled) killAll();
    } catch (e) {
      report(e);
    }
  }

  // Silence at once: stop slide and every source (including ones scheduled ahead).
  function killAll() {
    slideOn = false;
    clearSlideTimer();
    try {
      if (!ctx) return;
      const at = ctx.currentTime + 0.08; // after the master ramp has gone quiet
      if (slideV) {
        const v = slideV;
        slideV = null;
        try {
          v.g.gain.cancelScheduledValues(ctx.currentTime);
          v.g.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
        } catch {
          /* ignore */
        }
        stopNode(v.src, at);
        v.src.onended = () => safeDisconnect(v.src, v.bp, v.g);
      }
      for (const n of Array.from(live)) stopNode(n, at);
      voiceEnds.length = 0;
    } catch {
      /* ignore */
    }
  }

  function stopNode(n, at) {
    try {
      n.stop(at);
    } catch {
      /* already stopped or never started */
    }
  }

  function safeDisconnect(...nodes) {
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  // --- voice accounting -----------------------------------------------------------

  // Claim one voice slot until `end` (ctx time). False when the cap is reached.
  function claim(end) {
    const now = ctx.currentTime;
    for (let i = voiceEnds.length - 1; i >= 0; i--) if (voiceEnds[i] <= now) voiceEnds.splice(i, 1);
    if (voiceEnds.length >= MAX_VOICES) return false;
    voiceEnds.push(end);
    return true;
  }

  // --- building blocks ------------------------------------------------------------

  // Gain envelope: from near zero, linear attack, exponential decay back to near zero.
  function env(g, t, attack, peak, dur) {
    const a = Math.max(0.002, attack);
    const d = Math.max(a + 0.005, dur);
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(Math.max(FLOOR * 2, peak), t + a);
    g.gain.exponentialRampToValueAtTime(FLOOR, t + d);
    return d;
  }

  function track(src, ...others) {
    live.add(src);
    src.onended = () => {
      live.delete(src);
      safeDisconnect(src, ...others);
    };
  }

  // A pitched partial: osc -> gain -> master. opts: attack, endFreq, lp
  function tone(t, type, freq, dur, gain, opts) {
    const o = opts || {};
    const f0 = Math.max(20, freq);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (o.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.endFreq), t + dur);
    const g = ctx.createGain();
    const d = env(g, t, o.attack || 0.004, gain, dur);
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
    g.connect(master);
    osc.start(t);
    osc.stop(t + d + 0.03);
    track(osc, g, filt);
    return t + d;
  }

  // A burst of filtered noise. opts: attack, q, sweepTo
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
    g.connect(master);
    src.start(t, Math.random() * 0.4);
    src.stop(t + d + 0.03);
    track(src, f, g);
    return t + d;
  }

  // Vibraphone-ish bell: fundamental, a bright partial, a faint inharmonic one.
  function bell(t, f, gain, dur) {
    tone(t, 'sine', f, dur, gain);
    tone(t, 'sine', f * 4, dur * 0.35, gain * 0.14);
    tone(t, 'triangle', f * 2.0, dur * 0.6, gain * 0.28);
    return tone(t, 'sine', f * 2.76, dur * 0.25, gain * 0.08);
  }

  // --- sounds ---------------------------------------------------------------------

  // A soft push-off: low woody thump with a breath of noise.
  function shot(level) {
    const L = level01(level, 0.5);
    const t = ctx.currentTime + 0.003;
    if (!claim(t + 0.25)) return;
    tone(t, 'sine', 140 + 40 * L, 0.14, 0.2 + 0.32 * L, { endFreq: 58 });
    tone(t, 'triangle', 260, 0.06, 0.05 + 0.1 * L, { endFreq: 130, lp: 900 });
    noise(t, 0.09, 'bandpass', 700 + 500 * L, 0.04 + 0.12 * L, { q: 0.8, attack: 0.008 });
  }

  // One continuous band-passed noise voice, kept for the life of the context.
  function ensureSlide() {
    if (slideV) return slideV;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 500;
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(bp);
    bp.connect(g);
    g.connect(master);
    src.start(ctx.currentTime, Math.random() * 0.4);
    slideV = { src, bp, g };
    return slideV;
  }

  function slideEntry(level) {
    try {
      if (!ready()) {
        if (slideOn && !enabled) killAll();
        return;
      }
      slide(level);
    } catch (e) {
      report(e);
    }
  }

  function slide(level) {
    const L = level01(level, 0);
    const now = ctx.currentTime;
    if (L < 0.02) {
      if (slideV && slideOn) {
        slideV.g.gain.setTargetAtTime(0, now, 0.035); // silent well inside 150 ms
      }
      slideOn = false;
      clearSlideTimer();
      return;
    }
    const v = ensureSlide();
    slideOn = true;
    slideLastCall = Date.now();
    v.g.gain.setTargetAtTime(0.02 + 0.2 * Math.pow(L, 1.3), now, 0.06);
    v.bp.frequency.setTargetAtTime(380 + 2200 * L, now, 0.08);
    v.bp.Q.setTargetAtTime(0.7 + 0.8 * L, now, 0.08);
    armSlideTimer();
  }

  function armSlideTimer() {
    if (slideTimer !== null || typeof setTimeout !== 'function') return;
    slideTimer = setTimeout(slideWatch, 120);
    if (slideTimer && typeof slideTimer.unref === 'function') slideTimer.unref();
  }

  function clearSlideTimer() {
    if (slideTimer !== null && typeof clearTimeout === 'function') clearTimeout(slideTimer);
    slideTimer = null;
  }

  // No slide() call for 300 ms (tab hidden, game paused): fade out.
  function slideWatch() {
    slideTimer = null;
    try {
      if (!slideOn || !slideV || !ctx) return;
      if (Date.now() - slideLastCall > 300) {
        slideV.g.gain.setTargetAtTime(0, ctx.currentTime, 0.035);
        slideOn = false;
      } else {
        armSlideTimer();
      }
    } catch (e) {
      report(e);
    }
  }

  // Puck on puck: hard, short, slightly metallic clack.
  function knock(level) {
    const L = level01(level, 0.5);
    const now = ctx.currentTime;
    if (now - last.knock < 0.04) return;
    const t = now + 0.002;
    if (!claim(t + 0.15)) return;
    last.knock = now;
    const f = 1500 + 900 * L;
    const gn = 0.1 + 0.26 * L;
    tone(t, 'sine', f, 0.055, gn * 0.8);
    tone(t, 'sine', f * 2.76, 0.035, gn * 0.45);
    tone(t, 'triangle', f * 5.4, 0.02, gn * 0.22);
    tone(t, 'sine', 320 + 80 * L, 0.05, gn * 0.5, { endFreq: 200 }); // wood body
    noise(t, 0.016, 'highpass', 3200, 0.07 + 0.16 * L, { q: 0.7 });
  }

  // A puck drops off the edge: soft tumble, then a dull felt thud.
  function fall() {
    const now = ctx.currentTime;
    if (now - last.fall < 0.12) return;
    const t = now + 0.003;
    if (!claim(t + 0.55)) return;
    last.fall = now;
    const ticks = [0, 0.07, 0.125, 0.165];
    ticks.forEach((dt, i) => {
      noise(t + dt, 0.04, 'bandpass', 650 + i * 90, 0.07 - i * 0.01, { q: 1.2, attack: 0.004 });
      tone(t + dt, 'sine', 210 - i * 20, 0.05, 0.05, { endFreq: 130, attack: 0.006 });
    });
    const t2 = t + 0.24;
    tone(t2, 'sine', 90, 0.16, 0.34, { endFreq: 44, attack: 0.006 });
    noise(t2, 0.1, 'lowpass', 320, 0.12, { q: 0.6, attack: 0.006 });
  }

  // A puck that stopped short is taken off: a small quiet whisk.
  function short() {
    const now = ctx.currentTime;
    if (now - last.short < 0.1) return;
    const t = now + 0.003;
    if (!claim(t + 0.3)) return;
    last.short = now;
    noise(t, 0.2, 'bandpass', 1400, 0.05, { q: 1.1, attack: 0.06, sweepTo: 2600 });
  }

  // The table turns: a low wooden rumble that swells and settles, then a soft clunk.
  function spin(durMs, delayMs) {
    const dur = clamp(num(durMs, 1500), 150, 8000) / 1000;
    const delay = clamp(num(delayMs, 0), 0, 10000) / 1000;
    const t = ctx.currentTime + 0.005 + delay;
    if (!claim(t + dur + 0.4)) return;
    const peakAt = Math.max(0.05, dur * 0.4);
    // wooden rumble: low-passed noise whose cutoff rises and falls with the swell
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1.4;
    lp.frequency.setValueAtTime(90, t);
    lp.frequency.linearRampToValueAtTime(240, t + peakAt);
    lp.frequency.linearRampToValueAtTime(100, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(0.28, t + peakAt);
    g.gain.linearRampToValueAtTime(0.1, t + dur * 0.9);
    g.gain.linearRampToValueAtTime(FLOOR, t + dur);
    src.connect(lp);
    lp.connect(g);
    g.connect(master);
    src.start(t, Math.random() * 0.4);
    src.stop(t + dur + 0.03);
    track(src, lp, g);
    // two low hums that rise a little then settle
    for (const [type, f0, gn] of [
      ['sine', 52, 0.2],
      ['triangle', 78, 0.07],
    ]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.linearRampToValueAtTime(f0 * 1.3, t + peakAt);
      o.frequency.linearRampToValueAtTime(f0 * 0.95, t + dur);
      const og = ctx.createGain();
      og.gain.setValueAtTime(FLOOR, t);
      og.gain.linearRampToValueAtTime(gn, t + peakAt);
      og.gain.linearRampToValueAtTime(FLOOR, t + dur);
      o.connect(og);
      og.connect(master);
      o.start(t);
      o.stop(t + dur + 0.03);
      track(o, og);
    }
    // soft clunk as it stops
    const tc = t + dur;
    tone(tc, 'sine', 100, 0.14, 0.26, { endFreq: 52, attack: 0.005 });
    noise(tc, 0.05, 'lowpass', 520, 0.09, { q: 0.7, attack: 0.004 });
  }

  // Chalk on slate: one tick per point, then a small two-note bell. 0 = soft low knock.
  function score(points) {
    const n = clamp(Math.round(num(points, 0)), 0, 8);
    const t = ctx.currentTime + 0.005;
    if (n === 0) {
      if (!claim(t + 0.3)) return;
      tone(t, 'sine', 125, 0.16, 0.24, { endFreq: 70, attack: 0.005 });
      tone(t, 'triangle', 250, 0.07, 0.07, { endFreq: 140, lp: 800 });
      noise(t, 0.05, 'lowpass', 420, 0.06, { q: 0.7 });
      return;
    }
    const gap = 0.11;
    const tb = t + n * gap + 0.04;
    if (!claim(tb + 0.9)) return;
    for (let i = 0; i < n; i++) {
      const ti = t + i * gap;
      noise(ti, 0.025, 'bandpass', 3400 + i * 140, 0.16, { q: 2.5, attack: 0.002 });
      tone(ti, 'sine', 1900 + i * 70, 0.015, 0.03, { attack: 0.002 });
    }
    bell(tb, 784, 0.2, 0.55); // G5
    bell(tb + 0.13, 1047, 0.2, 0.7); // C6
  }

  // A short warm rising figure: three vibraphone notes and a held top.
  function win() {
    const t = ctx.currentTime + 0.005;
    if (!claim(t + 1.5)) return;
    bell(t, 523.25, 0.22, 0.5); // C5
    bell(t + 0.16, 659.25, 0.22, 0.5); // E5
    bell(t + 0.32, 783.99, 0.22, 0.55); // G5
    bell(t + 0.5, 1046.5, 0.24, 0.9); // C6
  }

  // A short falling two-note figure.
  function lose() {
    const t = ctx.currentTime + 0.005;
    if (!claim(t + 1.2)) return;
    tone(t, 'triangle', 392, 0.5, 0.2, { lp: 1800, attack: 0.01 }); // G4
    tone(t, 'sine', 784, 0.3, 0.04);
    tone(t + 0.22, 'triangle', 293.66, 0.8, 0.22, { lp: 1500, attack: 0.012 }); // D4
    tone(t + 0.22, 'sine', 587.33, 0.4, 0.04);
  }

  // A tiny wooden tick for buttons.
  function tap() {
    const t = ctx.currentTime + 0.002;
    if (!claim(t + 0.08)) return;
    tone(t, 'triangle', 760, 0.035, 0.16, { endFreq: 430, attack: 0.002 });
    noise(t, 0.012, 'bandpass', 1900, 0.05, { q: 1.5 });
  }

  return api;
}
