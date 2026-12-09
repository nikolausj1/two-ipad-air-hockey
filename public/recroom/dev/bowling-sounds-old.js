// Bowling sound: Web Audio only, synthesised, no sample files.
//
//   const sounds = createBowlingSounds(audio);   // audio = the shell's createAudio()
//   sounds.rolling(level01);                      // every frame while the ball rolls
//   sounds.hit(0.8);  sounds.cycle(cyclePlan('rack'));  sounds.call('strike', look);
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound). While output
// is null every call is a silent no-op, and nothing here ever throws. Each sound is two or three
// layers (a transient, a body, a tail) so it reads as wood, metal or a motor rather than a blip.
// Pure ES module: one import (the pinsetter's timing plan, for defaults), no DOM access.

import { cyclePlan, returnPlan } from '../games/bowling/cycle.js';

const FLOOR = 0.0001; // never ramp an exponential to 0
const MAX_EVENTS = 12; // short sounds alive at once; past this a new one is dropped
const MAX_EVENTS_HARD = 18; // the crash, the machine, the calls and the buzzer may use the last few
const MIN_GAP = 0.025; // the same sound is not started twice within 25 ms (ctx seconds)
const ROLL_STALE_MS = 140; // rolling() not called for this long and the voice fades itself

function num(x, def) {
  return typeof x === 'number' && Number.isFinite(x) ? x : def;
}
function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}
function level01(x, def) {
  return clamp(num(x, def), 0, 1);
}
function rand(a, b) {
  return a + Math.random() * (b - a);
}

// Bell partials (ratio to the prime, weight, decay share): a hum below the strike tone, a
// minor-third tierce and the odd upper partials of struck metal. Same family as the alley's bell.
const BELL_PARTIALS = [
  [0.5, 0.5, 1.0],
  [1.0, 1.0, 0.9],
  [1.183, 0.6, 0.7],
  [1.506, 0.5, 0.5],
  [2.0, 0.7, 0.45],
  [2.514, 0.3, 0.3],
  [2.662, 0.25, 0.25],
];

const PLAN_KEYS = ['guardAt', 'liftAt', 'liftedAt', 'backAt', 'clearAt', 'fwdAt', 'setAt', 'downAt', 'upAt', 'total'];
const RETURN_KEYS = ['liftAt', 'underAt', 'showAt', 'total'];

// A plan with every field a finite, non-decreasing number of ms (missing ones from the defaults),
// returned in seconds. A broken plan from the table never makes the sound throw or go backwards.
function planSeconds(plan, keys, defaults) {
  const out = {};
  let prev = 0;
  for (const k of keys) {
    const v = clamp(num(plan && plan[k], defaults[k]), 0, 20000);
    prev = Math.max(prev, v);
    out[k] = prev / 1000;
  }
  return out;
}

export function createBowlingSounds(audio) {
  let ctx = null;
  let out = null;
  let noiseBuf = null;
  let noiseCtx = null;
  const voiceEnds = []; // ctx end times of live short sounds
  const lastAt = {}; // per sound name: ctx time it last started
  const live = new Map(); // source -> its gain node, so quiet() can silence everything
  let watch = null; // interval that fades the roll voice if nobody feeds it
  let roll = null; // the one standing voice of rolling(), or null while it is idle
  let rollSeen = 0;

  // Look up the output for this call. A new context (the shell rebuilt it) drops old state.
  function bind() {
    const o = audio && audio.output;
    if (!o || !o.ctx || !o.out) return false;
    if (o.ctx !== ctx) {
      ctx = o.ctx;
      roll = null; // its graph belongs to the old context
      voiceEnds.length = 0;
      live.clear();
      noiseBuf = null;
    }
    out = o.out;
    if (!noiseBuf || noiseCtx !== ctx) {
      // Built once: a second of white noise that every noise voice loops over.
      const rate = ctx.sampleRate || 44100;
      const len = Math.max(1, Math.floor(rate));
      noiseBuf = ctx.createBuffer(1, len, rate);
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

  // --- voice accounting -----------------------------------------------------------

  // The same sound twice inside 25 ms is dropped; false means "do not play".
  function gate(name) {
    const now = ctx.currentTime;
    if (name in lastAt && now - lastAt[name] < MIN_GAP && now >= lastAt[name]) return false;
    lastAt[name] = now;
    return true;
  }

  // Claim one event slot until `end` (ctx time). False when the cap is reached.
  function claim(end, hard) {
    const now = ctx.currentTime;
    for (let i = voiceEnds.length - 1; i >= 0; i--) if (voiceEnds[i] <= now) voiceEnds.splice(i, 1);
    if (voiceEnds.length >= (hard ? MAX_EVENTS_HARD : MAX_EVENTS)) return false;
    voiceEnds.push(end);
    return true;
  }

  // gate + claim in one: the usual start of a sound. Returns its start time, or -1.
  function begin(name, len, hard) {
    if (!gate(name)) return -1;
    const t = ctx.currentTime + 0.003;
    if (!claim(t + len, hard)) {
      delete lastAt[name];
      return -1;
    }
    return t;
  }

  // --- building blocks ------------------------------------------------------------

  // Gain envelope: linear attack from near zero, then either an exponential decay back to near
  // zero (a struck sound) or, with opts.flat, a held level and a short linear release (a motor, a
  // fanfare note). Every ramp starts and ends at a defined value, so nothing clicks.
  function env(g, t, attack, peak, dur, o) {
    const a = Math.max(0.0015, attack);
    const d = Math.max(a + 0.004, dur);
    const pk = Math.max(FLOOR * 2, peak);
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(pk, t + a);
    if (o && o.flat) {
      const rel = clamp(num(o.rel, 0.02), 0.002, d - a);
      g.gain.setValueAtTime(pk, t + d - rel);
      g.gain.linearRampToValueAtTime(FLOOR, t + d);
    } else {
      g.gain.exponentialRampToValueAtTime(FLOOR, t + d);
    }
    return d;
  }

  function finish(src, ...others) {
    src.onended = () => {
      live.delete(src);
      disconnectAll(src, ...others);
    };
  }

  // A pitched partial: osc -> (lowpass) -> gain -> out.
  // opts: attack, endFreq, lp, lpEnd, flat, rel
  function tone(t, type, freq, dur, gain, opts) {
    const o = opts || {};
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t);
    if (o.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.endFreq), t + dur);
    const g = ctx.createGain();
    const d = env(g, t, o.attack || 0.003, gain, dur, o);
    let filt = null;
    if (o.lp) {
      filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(o.lp, t);
      if (o.lpEnd) filt.frequency.exponentialRampToValueAtTime(Math.max(20, o.lpEnd), t + d);
      osc.connect(filt);
      filt.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(out);
    osc.start(t);
    osc.stop(t + d + 0.03);
    live.set(osc, g);
    finish(osc, g, filt);
    return t + d;
  }

  // A burst of filtered noise. opts: attack, q, sweepTo, flat, rel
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
    const d = env(g, t, o.attack || 0.002, gain, dur, o);
    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(t, Math.random() * 0.4);
    src.stop(t + d + 0.03);
    live.set(src, g);
    finish(src, f, g);
    return t + d;
  }

  // Many tiny noise ticks through ONE source and filter: `times` are offsets from t (s), `gains`
  // the peak of each. Cheap enough for a scatter of pin knocks or a chain pulling.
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
    const order = times.map((_, i) => i).sort((a, b) => times[a] - times[b]);
    let last = -1;
    for (const i of order) {
      const a = Math.max(t + times[i], last + 0.004);
      g.gain.setValueAtTime(FLOOR, a);
      g.gain.linearRampToValueAtTime(Math.max(FLOOR * 2, gains[i]), a + 0.0015);
      g.gain.exponentialRampToValueAtTime(FLOOR, a + tickLen);
      last = a + tickLen;
      end = last;
    }
    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(t, Math.random() * 0.4);
    src.stop(end + 0.03);
    live.set(src, g);
    finish(src, f, g);
    return end;
  }

  // One strike of a bell: inharmonic partials, each with its own decay, a faint beating twin of
  // the prime, and a hammer click. `partials` trims the list for rapid runs.
  function bellStrike(t, f0, gain, dur, partials) {
    const n = Math.min(partials, BELL_PARTIALS.length);
    for (let i = 0; i < n; i++) {
      const [ratio, w, share] = BELL_PARTIALS[i];
      tone(t, 'sine', f0 * ratio, Math.max(0.12, dur * share), gain * w, { attack: 0.0015 });
    }
    if (n > 1) tone(t, 'sine', f0 * 1.004, dur * 0.8, gain * 0.45, { attack: 0.0015 }); // slow beat
    noise(t, 0.012, 'bandpass', 4200, gain * 0.5, { q: 1.2 });
  }

  // One pin knocking: a hollow wooden tube (a body near 600 to 1200 Hz, an inharmonic overtone at
  // about 2.4 times that) over a few tens of ms. Its noise click is added by the caller's train.
  function pinKnock(t, gn, f) {
    tone(t, 'sine', f, 0.06, gn, { attack: 0.001, endFreq: f * 0.9 });
    tone(t, 'sine', f * 2.4, 0.03, gn * 0.45, { attack: 0.001 });
  }

  // A scatter of `n` pin knocks over `span` seconds from t, front-loaded, one noise train for the
  // clicks. `top` is the loudest knock's gain. Used by the crash, the pit and the pinsetter.
  function scatter(t, n, span, top, fLo, fHi) {
    const times = [];
    const gains = [];
    for (let i = 0; i < n; i++) {
      const u = (i + rand(0.1, 0.9)) / n;
      const at = 0.01 + span * Math.pow(u, 1.4);
      const g = top * (1 - 0.55 * u) * rand(0.7, 1);
      pinKnock(t + at, g, rand(fLo, fHi));
      times.push(at);
      gains.push(g * 1.1);
    }
    if (n > 0) noiseTrain(t, times, 0.008, 'bandpass', 2300, 1.2, gains);
  }

  // A heavy mechanical clunk: a body thump, a mid knock and a short noise of metal on wood.
  function clunk(t, gn, f) {
    tone(t, 'sine', f, 0.16, gn, { attack: 0.003, endFreq: f * 0.5 });
    tone(t, 'sine', f * 2.1, 0.07, gn * 0.5, { attack: 0.002, endFreq: f * 1.6 });
    noise(t, 0.035, 'lowpass', 900, gn * 0.5, { q: 0.8, attack: 0.002 });
  }

  // --- the rolling ball -----------------------------------------------------------

  // ONE standing voice for the whole module, fed the ball's speed (0 to 1) every frame. Looped
  // noise in two bands: a body (a lowpass around 70 to 230 Hz, the weight of the ball on the wood)
  // and the boards (a bandpass from 300 up to 900 Hz that brightens with speed), both through a
  // wobble gain moved by two slow oscillators (the ball is never perfectly round, and it passes
  // joints), and a sub hum under them. Everything eases with setTargetAtTime and is touched only
  // when the level moved by more than 0.02.
  const ROLL_TC = 0.05;
  function rollParams(r, L) {
    const now = ctx.currentTime;
    r.master.gain.setTargetAtTime(0.42 * Math.pow(L, 0.8), now, ROLL_TC);
    r.bodyLp.frequency.setTargetAtTime(70 + 160 * L, now, ROLL_TC);
    r.woodBp.frequency.setTargetAtTime(300 + 600 * L, now, ROLL_TC);
    r.woodG.gain.setTargetAtTime(0.35 + 0.5 * L, now, ROLL_TC);
    r.hum.frequency.setTargetAtTime(36 + 42 * L, now, ROLL_TC);
    r.humG.gain.setTargetAtTime(0.1 + 0.2 * L, now, ROLL_TC);
    r.lfoA.frequency.setTargetAtTime(1.4 + 5 * L, now, 0.2);
    r.level = L;
  }

  function buildRoll() {
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const bodyLp = ctx.createBiquadFilter();
    bodyLp.type = 'lowpass';
    bodyLp.frequency.value = 100;
    bodyLp.Q.value = 0.9;
    const bodyG = ctx.createGain();
    bodyG.gain.value = 3.2; // a lowpassed noise is very quiet before this
    const woodBp = ctx.createBiquadFilter();
    woodBp.type = 'bandpass';
    woodBp.frequency.value = 400;
    woodBp.Q.value = 0.6;
    const woodG = ctx.createGain();
    woodG.gain.value = 0.5;
    const wob = ctx.createGain();
    wob.gain.value = 0.7;
    const master = ctx.createGain();
    master.gain.value = 0;
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 40;
    const humG = ctx.createGain();
    humG.gain.value = 0.1;
    const lfoA = ctx.createOscillator();
    lfoA.type = 'sine';
    lfoA.frequency.value = rand(1.4, 2.2);
    const lfoB = ctx.createOscillator();
    lfoB.type = 'sine';
    lfoB.frequency.value = rand(3.1, 4.7);
    const dA = ctx.createGain();
    dA.gain.value = 0.2;
    const dB = ctx.createGain();
    dB.gain.value = 0.12;
    src.connect(bodyLp);
    bodyLp.connect(bodyG);
    bodyG.connect(wob);
    src.connect(woodBp);
    woodBp.connect(woodG);
    woodG.connect(wob);
    wob.connect(master);
    hum.connect(humG);
    humG.connect(master);
    master.connect(out);
    lfoA.connect(dA);
    dA.connect(wob.gain);
    lfoB.connect(dB);
    dB.connect(wob.gain);
    src.start(now, Math.random() * 0.4);
    hum.start(now);
    lfoA.start(now);
    lfoB.start(now);
    return { ctx, src, hum, lfoA, lfoB, bodyLp, bodyG, woodBp, woodG, wob, master, humG, dA, dB, level: -1 };
  }

  // Release the voice. hard: silence and cut it now (quiet(), sound off); otherwise ease out in ~120 ms.
  function dropRoll(hard) {
    const r = roll;
    if (!r) return;
    roll = null;
    try {
      const now = r.ctx.currentTime;
      r.master.gain.cancelScheduledValues(now);
      if (hard) r.master.gain.setValueAtTime(0, now);
      else r.master.gain.setTargetAtTime(0, now, 0.03);
      const stopT = now + (hard ? 0.01 : 0.16);
      r.src.stop(stopT);
      r.hum.stop(stopT);
      r.lfoA.stop(stopT);
      r.lfoB.stop(stopT);
      if (hard) disconnectAll(r.master);
    } catch {
      /* ignore */
    }
    finish(r.src, r.bodyLp, r.bodyG, r.woodBp, r.woodG, r.wob, r.master);
    finish(r.hum, r.humG);
    finish(r.lfoA, r.dA);
    finish(r.lfoB, r.dB);
  }

  function startWatch() {
    if (watch !== null || typeof setInterval !== 'function') return;
    watch = setInterval(() => {
      try {
        if (!roll || Date.now() - rollSeen > ROLL_STALE_MS) {
          dropRoll(false);
          stopWatch();
        }
      } catch {
        stopWatch();
      }
    }, 40);
    if (watch && typeof watch.unref === 'function') watch.unref();
  }

  function stopWatch() {
    if (watch !== null && typeof clearInterval === 'function') clearInterval(watch);
    watch = null;
  }

  // Called every frame: must stay cheap. Builds the voice once, then only moves params on a change.
  function rolling(level) {
    try {
      const L = level01(level, 0);
      if (!bind()) {
        dropRoll(true); // sound off: nothing keeps running
        stopWatch();
        return;
      }
      if (L < 0.01) {
        dropRoll(false);
        stopWatch();
        return;
      }
      rollSeen = Date.now();
      if (!roll) {
        if (L < 0.02) return;
        roll = buildRoll();
      }
      if (Math.abs(L - roll.level) > 0.02) rollParams(roll, L);
      startWatch();
    } catch {
      /* a sound must never break the game */
    }
  }

  // Stop everything at once: the standing voice, and every short sound still sounding or still
  // waiting to start. Works from the last known context even when output has just gone null.
  function quiet() {
    try {
      dropRoll(true);
      stopWatch();
      if (!ctx) return;
      const now = ctx.currentTime;
      for (const [src, g] of Array.from(live)) {
        try {
          g.gain.cancelScheduledValues(now);
          g.gain.setTargetAtTime(0, now, 0.012);
          src.stop(now + 0.08);
        } catch {
          /* ignore */
        }
      }
      live.clear();
      voiceEnds.length = 0;
    } catch {
      /* ignore */
    }
  }

  // --- short sounds ---------------------------------------------------------------

  // The ball set down on the lane: a soft thud of a heavy ball on maple (a body near 120 Hz, a
  // faint wooden tap above it) and, for a harder drop, one small bounce 120 ms later.
  function release(level) {
    const L = level01(level, 0.5);
    const t = begin('release', 0.4);
    if (t < 0) return;
    tone(t, 'sine', 125 * rand(0.96, 1.04), 0.13 + 0.05 * L, 0.12 + 0.26 * L, { attack: 0.004, endFreq: 78 });
    tone(t, 'sine', 420, 0.05, 0.03 + 0.06 * L, { attack: 0.003, endFreq: 330 });
    noise(t, 0.04, 'lowpass', 700, 0.03 + 0.07 * L, { q: 0.7, attack: 0.003 });
    if (L > 0.4) {
      const tb = t + rand(0.11, 0.14);
      tone(tb, 'sine', 140, 0.07, 0.04 + 0.08 * L, { attack: 0.003, endFreq: 95 });
      noise(tb, 0.02, 'lowpass', 650, 0.02 + 0.03 * L, { q: 0.7 });
    }
  }

  // The crash, the loudest thing in the game. A body thump (a sine falling 110 to 52 Hz and a
  // triangle above it), a wide noise of wood against wood, and a scatter of hollow pin knocks
  // (600 to 1200 Hz with a bright click each) over about 300 to 500 ms, more and longer for a
  // harder hit, then the pins rolling out. The summed peak stays under 0.9 (the knocks start a
  // few ms after the body, and the body decays within 150 ms).
  function hit(level) {
    const L = level01(level, 0.6);
    const t = begin('hit', 1.3, true);
    if (t < 0) return;
    tone(t, 'sine', 110 * rand(0.95, 1.05), 0.25 + 0.15 * L, 0.18 + 0.14 * L, { attack: 0.003, endFreq: 52 });
    tone(t, 'triangle', 190 * rand(0.95, 1.05), 0.14 + 0.1 * L, 0.05 + 0.06 * L, { attack: 0.002, endFreq: 95, lp: 700 });
    noise(t, 0.12 + 0.1 * L, 'lowpass', 500, 0.05 + 0.08 * L, { q: 0.7, attack: 0.002 });
    noise(t, 0.2 + 0.2 * L, 'bandpass', 1600, 0.03 + 0.06 * L, { q: 0.5, attack: 0.004 });
    scatter(t, 4 + Math.round(10 * L), 0.26 + 0.22 * L, 0.035 + 0.05 * L, 600, 1200);
    noise(t + 0.1, 0.45 + 0.25 * L, 'bandpass', 520, 0.02 + 0.035 * L, { q: 0.8, attack: 0.1, sweepTo: 300 });
  }

  // Pin against pin: hollow and bright. A wooden tube struck on its side: a fundamental near
  // 800 to 1300 Hz, an overtone at 2.4 and one at 3.9 times that, a bright click of noise, 20 dB
  // down in 25 to 40 ms. A harder clack gets a second small knock as the pins part.
  function clack(level) {
    const L = level01(level, 0.5);
    const t = begin('clack', 0.2);
    if (t < 0) return;
    const f = rand(800, 1300);
    const gn = 0.07 + 0.2 * L;
    tone(t, 'sine', f, 0.05 + 0.03 * L, gn, { attack: 0.001, endFreq: f * 0.92 });
    tone(t, 'sine', f * 2.4, 0.03, gn * 0.5, { attack: 0.001 });
    tone(t, 'sine', f * 3.9, 0.018, gn * 0.25, { attack: 0.001 });
    noise(t, 0.012, 'bandpass', 3200, gn * 0.6, { q: 1.1, attack: 0.001 });
    if (L > 0.6) {
      const t2 = t + rand(0.03, 0.05);
      tone(t2, 'sine', f * 0.85, 0.035, gn * 0.35, { attack: 0.001 });
      noise(t2, 0.008, 'bandpass', 2600, gn * 0.2, { q: 1 });
    }
  }

  // A pin or the ball against a kickback: a duller thump. A low body near 150 Hz, a woody
  // 400 Hz tap and soft noise, nothing above 1.5 kHz.
  function wall(level) {
    const L = level01(level, 0.5);
    const t = begin('wall', 0.25);
    if (t < 0) return;
    tone(t, 'sine', 155 * rand(0.95, 1.05), 0.1 + 0.05 * L, 0.08 + 0.24 * L, { attack: 0.002, endFreq: 100 });
    tone(t, 'sine', 420 * rand(0.95, 1.05), 0.05, 0.03 + 0.1 * L, { attack: 0.002, endFreq: 330 });
    noise(t, 0.04, 'lowpass', 900, 0.03 + 0.1 * L, { q: 0.7, attack: 0.002 });
  }

  // A pin going over for good: the first knock as it hits the deck, then two smaller, lower
  // bounces as it settles on its side and rolls a little.
  function fall() {
    const t = begin('fall', 0.45);
    if (t < 0) return;
    const f = rand(520, 760);
    tone(t, 'sine', f, 0.08, 0.14, { attack: 0.001, endFreq: f * 0.85 });
    tone(t, 'sine', f * 2.3, 0.04, 0.05, { attack: 0.001 });
    noise(t, 0.02, 'bandpass', 1800, 0.07, { q: 0.9 });
    const t1 = t + rand(0.07, 0.09);
    tone(t1, 'sine', f * 0.9, 0.06, 0.07, { attack: 0.001, endFreq: f * 0.78 });
    noise(t1, 0.012, 'bandpass', 1600, 0.03, { q: 0.9 });
    const t2 = t1 + rand(0.06, 0.09);
    tone(t2, 'sine', f * 0.8, 0.05, 0.035, { attack: 0.001, endFreq: f * 0.7 });
  }

  // The ball dropping into the gutter and running down it: a hollow thunk of the drop, then
  // about 0.8 s of a hollow, rolling thrum (a bandpass around 220 Hz that falls as the ball
  // slows, on a wobble) and a low sub under it.
  function gutter() {
    const t = begin('gutter', 1.1);
    if (t < 0) return;
    tone(t, 'sine', 130, 0.14, 0.2, { attack: 0.003, endFreq: 75 });
    noise(t, 0.04, 'lowpass', 600, 0.06, { q: 0.7 });
    const tr = t + 0.06;
    const rd = 0.8;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(260, tr);
    bp.frequency.linearRampToValueAtTime(150, tr + rd);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, tr);
    const steps = 14;
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const wob = 0.7 + 0.3 * Math.abs(Math.sin(i * 2.1));
      g.gain.linearRampToValueAtTime(Math.max(FLOOR * 2, 0.55 * Math.min(1, p * 6) * (1 - 0.6 * p) * wob), tr + rd * p);
    }
    g.gain.linearRampToValueAtTime(FLOOR, tr + rd + 0.05);
    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    src.start(tr, Math.random() * 0.4);
    src.stop(tr + rd + 0.1);
    live.set(src, g);
    finish(src, bp, g);
    tone(tr, 'sine', 72, rd, 0.1, { attack: 0.05, endFreq: 48, flat: true, rel: 0.2 });
  }

  // The ball into the pit cushion: a dull, deep thud (a body at 90 Hz) with the cushion's soft
  // low-passed noise fading over 0.25 s, no wooden sound at all.
  function pit(level) {
    const L = level01(level, 0.5);
    const t = begin('pit', 0.5);
    if (t < 0) return;
    tone(t, 'sine', 95 * rand(0.96, 1.04), 0.22 + 0.08 * L, 0.14 + 0.3 * L, { attack: 0.004, endFreq: 48 });
    noise(t, 0.2 + 0.1 * L, 'lowpass', 320, 0.05 + 0.12 * L, { q: 0.7, attack: 0.004, sweepTo: 150 });
    tone(t + 0.02, 'sine', 210, 0.1, 0.03 + 0.06 * L, { attack: 0.01, endFreq: 150 });
  }

  // A ball chosen on the rack: a hard resin tock (a body near 520 Hz) with a click, and a small
  // answering knock of the next ball along.
  function pick() {
    const t = begin('pick', 0.25);
    if (t < 0) return;
    tone(t, 'sine', 520, 0.07, 0.16, { attack: 0.002, endFreq: 430 });
    tone(t, 'sine', 1380, 0.04, 0.08, { attack: 0.001 });
    noise(t, 0.01, 'bandpass', 2600, 0.1, { q: 1.4 });
    const t2 = t + 0.055;
    tone(t2, 'sine', 1150, 0.04, 0.05, { attack: 0.001 });
    noise(t2, 0.008, 'bandpass', 2200, 0.04, { q: 1.2 });
  }

  // --- the pinsetter --------------------------------------------------------------

  // The motor under the whole cycle: a low sawtooth (about 48 Hz, lowpassed) with mains hum at
  // 120 and 240 Hz, swelling in from t0, loaded (a little higher and louder) while the table or
  // the sweep move, and winding down at the end. `loads` are [start s, end s] spans.
  function motor(t, total, loads) {
    const pts = [[0, 0.5]];
    for (const [a, b] of loads) {
      if (b - a < 0.05) continue;
      pts.push([a, 0.5], [a + 0.08, 1], [Math.max(a + 0.08, b - 0.06), 1], [b, 0.5]);
    }
    const dur = total + 0.25;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(44, t);
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.setValueAtTime(120, t);
    const hum2 = ctx.createOscillator();
    hum2.type = 'sine';
    hum2.frequency.setValueAtTime(240, t);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    lp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.18);
    let last = t + 0.18;
    for (const [s, k] of pts.slice(1)) {
      const at = Math.max(last, t + s);
      g.gain.linearRampToValueAtTime(0.07 * k, at);
      osc.frequency.linearRampToValueAtTime(44 + 8 * (k - 0.5) * 2, at);
      last = at;
    }
    g.gain.linearRampToValueAtTime(0.05, t + total);
    g.gain.linearRampToValueAtTime(FLOOR, t + dur);
    osc.frequency.linearRampToValueAtTime(34, t + dur);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(FLOOR, t);
    g2.gain.linearRampToValueAtTime(0.025, t + 0.25);
    g2.gain.linearRampToValueAtTime(0.025, t + total);
    g2.gain.linearRampToValueAtTime(FLOOR, t + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(out);
    hum.connect(g2);
    hum2.connect(g2);
    g2.connect(out);
    for (const o of [osc, hum, hum2]) {
      o.start(t);
      o.stop(t + dur + 0.03);
    }
    live.set(osc, g);
    live.set(hum, g2);
    live.set(hum2, g2);
    finish(osc, lp, g);
    finish(hum, g2);
    finish(hum2);
  }

  // A rising or falling electric whirr: a lowpassed sawtooth sliding f0 to f1 and a band of noise
  // sliding with it, held flat between a short fade in and out.
  function whirr(t, dur, f0, f1, gn) {
    if (dur < 0.06) return;
    tone(t, 'sawtooth', f0, dur, gn, { attack: 0.05, endFreq: f1, lp: 1100, flat: true, rel: 0.05 });
    tone(t, 'square', f0 * 2.01, dur, gn * 0.35, { attack: 0.06, endFreq: f1 * 2.01, lp: 1500, flat: true, rel: 0.05 });
    noise(t, dur, 'bandpass', f0 * 6, gn * 0.5, { q: 1.5, attack: 0.05, sweepTo: f1 * 6, flat: true, rel: 0.05 });
  }

  // The pinsetter for one cycle. From the plan (ms from the moment the pins are counted): the
  // sweep bar drops with a clunk at guardAt; for a 'spare' the table comes down at liftAt with a
  // whirr, meets the pins with a clunk and lifts them by liftedAt (a latch clack); the sweep runs
  // back from backAt to clearAt with a rising whirr and a rattle of pins pushed along, ending in a
  // fall of pins into the pit; it comes forward again (fwdAt, a falling whirr); the table comes
  // down with the pins from setAt, and downAt is the heavy clunk of it meeting the deck with the
  // pins knocking on it (ten for a 'rack', fewer for a 'spare'); upAt the table rises and the
  // sweep lifts; at total the motor winds down.
  function cycle(plan) {
    const kind = plan && plan.kind === 'rack' ? 'rack' : 'spare';
    const p = planSeconds(plan, PLAN_KEYS, cyclePlan(kind));
    const t = begin('cycle', p.total + 0.5, true);
    if (t < 0) return;
    const at = (s) => t + s;
    const lifts = kind === 'spare' && p.liftedAt - p.liftAt > 0.1;
    motor(t, p.total, [
      [p.guardAt, p.guardAt + 0.25],
      lifts ? [p.liftAt, p.liftedAt] : [0, 0],
      [p.backAt, p.fwdAt],
      [p.fwdAt, p.setAt],
      [p.setAt, p.downAt],
      [p.upAt - 0.1, p.total],
    ]);
    // the sweep bar comes down in front of the deck
    clunk(at(p.guardAt + 0.18), 0.16, 140);
    if (lifts) {
      // the table comes down onto the standing pins and picks them up
      whirr(at(p.liftAt), Math.min(0.32, p.liftedAt - p.liftAt), 90, 170, 0.05);
      clunk(at(p.liftAt + Math.min(0.3, (p.liftedAt - p.liftAt) * 0.4)), 0.22, 110);
      whirr(at(p.liftAt + 0.4), Math.max(0, p.liftedAt - p.liftAt - 0.5), 170, 110, 0.04);
      tone(at(p.liftedAt), 'sine', 900, 0.05, 0.07, { attack: 0.001 }); // the latch
      noise(at(p.liftedAt), 0.015, 'bandpass', 2400, 0.08, { q: 1.5, attack: 0.001 });
    }
    // the sweep goes back and clears the deck
    const back = p.clearAt - p.backAt;
    whirr(at(p.backAt), back, 80, 250, 0.06);
    noise(at(p.backAt), back, 'bandpass', 420, 0.07, { q: 0.8, attack: 0.1, sweepTo: 700, flat: true, rel: 0.1 }); // pins pushed on the boards
    scatter(at(p.backAt + back * 0.25), 6, Math.max(0.1, back * 0.55), 0.04, 600, 1000);
    clunk(at(p.clearAt - 0.03), 0.2, 85);
    scatter(at(p.clearAt - 0.02), 6, 0.22, 0.05, 520, 950); // the pins fall into the pit
    // the sweep comes forward again
    whirr(at(p.fwdAt), p.setAt - p.fwdAt, 230, 90, 0.045);
    // the table comes down with the pins and sets them on the deck
    whirr(at(p.setAt), Math.max(0, p.downAt - p.setAt - 0.05), 100, 190, 0.05);
    clunk(at(p.downAt), 0.3, 100);
    clunk(at(p.downAt + 0.01), 0.12, 210);
    scatter(at(p.downAt), kind === 'rack' ? 10 : 5, 0.13, 0.05, 650, 1150);
    // up again: the table rises, the sweep lifts
    whirr(at(p.upAt), Math.max(0, p.total - p.upAt - 0.04), 200, 100, 0.04);
    clunk(at(p.upAt + 0.12), 0.1, 160);
    tone(at(p.total - 0.02), 'sine', 760, 0.04, 0.05, { attack: 0.001 }); // the last latch
  }

  // The ball coming home (plan in ms from the moment it reaches the pit). liftAt: the lift takes
  // it, a clank and a short motor whine. From underAt a far rumble under the lane (lowpassed
  // noise sliding 90 up to 260 Hz, with the wobble of board joints, and a sub), growing to
  // showAt, where the hood opens (a brighter band added) and it keeps rising until total, then
  // the solid knock of ball on ball and one soft settle.
  function returnBall(plan) {
    const p = planSeconds(plan, RETURN_KEYS, returnPlan());
    const t = begin('return', p.total + 0.4, true);
    if (t < 0) return;
    const at = (s) => t + s;
    // the lift
    clunk(at(p.liftAt), 0.1, 150);
    tone(at(p.liftAt), 'sawtooth', 70, Math.max(0.1, p.underAt - p.liftAt), 0.04, { attack: 0.08, endFreq: 110, lp: 300, flat: true, rel: 0.1 });
    // the rumble down the track
    const rd = Math.max(0.2, p.total - p.underAt);
    const t0 = at(p.underAt);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1.1;
    lp.frequency.setValueAtTime(90, t0);
    lp.frequency.linearRampToValueAtTime(260, t0 + rd);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t0);
    const steps = 24;
    const showFrac = clamp((p.showAt - p.underAt) / rd, 0.2, 1);
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const grow = u < showFrac ? 0.1 + 0.4 * (u / showFrac) : 0.5 + 0.2 * ((u - showFrac) / Math.max(0.05, 1 - showFrac));
      const wob = 0.7 + 0.3 * Math.abs(Math.sin(i * 1.7));
      g.gain.linearRampToValueAtTime(Math.max(FLOOR * 2, grow * wob * 1.1), t0 + rd * u * 0.97);
    }
    g.gain.linearRampToValueAtTime(FLOOR, t0 + rd);
    src.connect(lp);
    lp.connect(g);
    g.connect(out);
    src.start(t0, Math.random() * 0.4);
    src.stop(t0 + rd + 0.1);
    live.set(src, g);
    finish(src, lp, g);
    tone(t0, 'sine', 46, rd, 0.12, { attack: 0.3, endFreq: 88, flat: true, rel: 0.15 });
    // the ball comes out of the hood: a brighter band of the track
    const th = at(p.showAt);
    noise(th, Math.max(0.1, p.total - p.showAt), 'bandpass', 650, 0.07, { q: 1.2, attack: 0.15, sweepTo: 1100, flat: true, rel: 0.08 });
    // the knock of ball on ball, and the settle
    const tk = at(p.total);
    tone(tk, 'sine', 1150, 0.07, 0.2, { attack: 0.001, endFreq: 1050 });
    tone(tk, 'sine', 760, 0.06, 0.12, { attack: 0.001 });
    tone(tk, 'sine', 165, 0.12, 0.2, { attack: 0.002, endFreq: 105 });
    noise(tk, 0.012, 'bandpass', 2400, 0.12, { q: 1 });
    tone(tk + 0.07, 'sine', 1020, 0.05, 0.06, { attack: 0.001 });
    tone(tk + 0.07, 'sine', 140, 0.06, 0.05, { attack: 0.002, endFreq: 100 });
    tone(tk + 0.13, 'sine', 980, 0.035, 0.025, { attack: 0.001 });
  }

  // The foul buzzer: a harsh mains-style buzz of half a second. Square and sawtooth near 100 Hz
  // (a rectified mains hum: every harmonic, none of them tuned), a second slightly off-pitch pair
  // for the beating that makes it ugly, a rasp of noise, a quick on and off.
  function buzzer() {
    const t = begin('buzzer', 0.7, true);
    if (t < 0) return;
    const d = 0.52;
    const o = { attack: 0.008, flat: true, rel: 0.03 };
    tone(t, 'sawtooth', 100, d, 0.1, { ...o, lp: 2600 });
    tone(t, 'square', 100.7, d, 0.07, { ...o, lp: 2200 });
    tone(t, 'sawtooth', 200.9, d, 0.05, { ...o, lp: 3000 });
    tone(t, 'square', 50, d, 0.08, { ...o, lp: 400 });
    noise(t, d, 'bandpass', 1500, 0.05, { q: 0.6, attack: 0.01, flat: true, rel: 0.03 });
  }

  // --- the calls ------------------------------------------------------------------

  // Look 0: a bell and nothing electronic. A strike one bell, a double two, a turkey a longer
  // ringing run ending on a long bell, a spare a single higher ding, a gutter a dull wooden
  // knock, a split two soft falling notes, a foul two flat clanks.
  function callMechanical(kind, t) {
    const f0 = 1180;
    switch (kind) {
      case 'strike':
        bellStrike(t, f0, 0.14, 1.5, 7);
        break;
      case 'double':
        bellStrike(t, f0, 0.12, 0.9, 5);
        bellStrike(t + 0.24, f0 * 1.06, 0.14, 1.4, 7);
        break;
      case 'turkey':
        for (let i = 0; i < 6; i++) bellStrike(t + i * 0.09, f0 * (1 + 0.003 * (i % 2)), 0.08, 0.5, 3);
        bellStrike(t + 0.6, f0 * 1.06, 0.14, 1.35, 7);
        break;
      case 'spare':
        bellStrike(t, 1580, 0.12, 1.0, 5);
        break;
      case 'gutter':
        tone(t, 'sine', 120, 0.2, 0.32, { attack: 0.003, endFreq: 65 });
        tone(t, 'sine', 330, 0.07, 0.1, { attack: 0.002, endFreq: 250 });
        noise(t, 0.05, 'lowpass', 500, 0.12, { q: 0.7 });
        break;
      case 'split':
        bellStrike(t, 990, 0.1, 0.8, 4);
        bellStrike(t + 0.26, 740, 0.1, 1.1, 4);
        break;
      case 'foul':
        for (let i = 0; i < 2; i++) {
          const tc = t + i * 0.22;
          tone(tc, 'sine', 175, 0.14, 0.26, { attack: 0.002, endFreq: 105 });
          tone(tc, 'sine', 640, 0.06, 0.1, { attack: 0.001 });
          noise(tc, 0.025, 'bandpass', 1400, 0.12, { q: 0.9 });
        }
        break;
      default:
    }
  }

  // One note of a late-1970s arcade fanfare: two square waves a hair apart (the chorus of a cheap
  // sound chip) through a lowpass, flat with a short release.
  function chip(t, f, len, gn, endFreq) {
    const o = { attack: 0.004, flat: true, rel: Math.min(0.05, len * 0.4), lp: 3600, endFreq };
    tone(t, 'square', f, len, gn, o);
    tone(t, 'square', f * 1.008, len, gn * 0.6, { ...o, endFreq: endFreq ? endFreq * 1.008 : undefined });
  }
  function run(t, notes, step, len, gn) {
    notes.forEach((f, i) => chip(t + i * step, f, len, gn));
    return t + notes.length * step;
  }

  // Look 1: square-wave fanfares, each call its own shape.
  function callArcade(kind, t) {
    const g = 0.09;
    switch (kind) {
      case 'strike': {
        const e = run(t, [523, 659, 784, 1047], 0.07, 0.065, g);
        chip(e, 1047, 0.5, g);
        chip(e, 1319, 0.5, g * 0.8);
        for (let i = 0; i < 6; i++) chip(e + 0.5 + i * 0.04, i % 2 ? 1568 : 2093, 0.035, g * 0.5);
        break;
      }
      case 'double': {
        const e = run(t, [523, 659, 784, 1047], 0.065, 0.06, g);
        const e2 = run(e, [659, 784, 1047, 1319], 0.065, 0.06, g);
        chip(e2, 1047, 0.5, g);
        chip(e2, 1319, 0.5, g * 0.8);
        break;
      }
      case 'turkey': {
        for (let i = 0; i < 3; i++) chip(t + i * 0.13, 392, 0.09, g);
        for (let i = 0; i < 12; i++) chip(t + 0.42 + i * 0.04, i % 2 ? 880 : 740, 0.036, g * 0.9);
        const e = run(t + 0.92, [523, 659, 784, 1047, 1319], 0.06, 0.055, g);
        chip(e, 1047, 0.55, g);
        chip(e, 1568, 0.55, g * 0.7);
        break;
      }
      case 'spare':
        chip(t, 784, 0.14, g);
        chip(t + 0.15, 1047, 0.5, g);
        chip(t + 0.15, 1568, 0.5, g * 0.5);
        break;
      case 'gutter':
        run(t, [330, 262, 196], 0.18, 0.16, g);
        chip(t + 0.56, 196, 0.55, g, 62);
        break;
      case 'foul':
        for (let i = 0; i < 6; i++) chip(t + i * 0.12, i % 2 ? 311 : 466, 0.1, g * 1.1);
        chip(t + 0.74, 156, 0.25, g * 1.1);
        break;
      case 'split':
        chip(t, 660, 0.45, g, 330);
        chip(t, 440, 0.45, g, 880);
        run(t + 0.5, [523, 659], 0.1, 0.09, g);
        chip(t + 0.7, 784, 0.25, g * 0.8);
        break;
      default:
    }
  }

  // A synth sweep: a detuned sawtooth pair rising (or falling) f0 to f1 through a lowpass that
  // opens as it goes.
  function sweep(t, f0, f1, dur, gn, lp0, lp1) {
    const o = { attack: 0.03, flat: true, rel: 0.08, endFreq: f1, lp: lp0, lpEnd: lp1 };
    tone(t, 'sawtooth', f0, dur, gn, o);
    tone(t, 'sawtooth', f0 * 1.012, dur, gn * 0.7, { ...o, endFreq: f1 * 1.012 });
  }
  function subDrop(t, dur, gn) {
    tone(t, 'sine', 130, dur, gn, { attack: 0.006, endFreq: 36 });
  }
  function sparkle(t, gn) {
    [1760, 2217, 2637].forEach((f, i) => tone(t + i * 0.035, 'sine', f, 0.5, gn, { attack: 0.003 }));
  }

  // Look 2: synth sweeps and a sub drop.
  function callSynth(kind, t) {
    switch (kind) {
      case 'strike':
        sweep(t, 180, 2400, 0.5, 0.1, 400, 6000);
        noise(t + 0.45, 0.35, 'highpass', 3000, 0.1, { q: 0.7, attack: 0.01 });
        subDrop(t + 0.5, 0.9, 0.34);
        sparkle(t + 0.55, 0.05);
        break;
      case 'double':
        sweep(t, 180, 1800, 0.4, 0.09, 400, 5000);
        sweep(t + 0.4, 300, 2800, 0.4, 0.1, 500, 7000);
        noise(t + 0.78, 0.3, 'highpass', 3000, 0.1, { q: 0.7, attack: 0.01 });
        subDrop(t + 0.8, 0.8, 0.34);
        sparkle(t + 0.85, 0.05);
        break;
      case 'turkey':
        sweep(t, 180, 1500, 0.4, 0.09, 400, 4500);
        sweep(t + 0.45, 260, 2100, 0.4, 0.09, 500, 5500);
        sweep(t + 0.9, 360, 3000, 0.4, 0.1, 600, 7500);
        noise(t + 1.28, 0.3, 'highpass', 3000, 0.1, { q: 0.7, attack: 0.01 });
        subDrop(t + 1.3, 0.6, 0.36);
        sparkle(t + 1.35, 0.05);
        break;
      case 'spare':
        sweep(t, 300, 1500, 0.4, 0.09, 600, 5000);
        tone(t + 0.4, 'sine', 2093, 0.5, 0.1, { attack: 0.003 });
        tone(t + 0.4, 'sine', 3135, 0.35, 0.05, { attack: 0.003 });
        subDrop(t + 0.4, 0.3, 0.18);
        break;
      case 'gutter':
        sweep(t, 700, 50, 0.9, 0.09, 2400, 200);
        tone(t + 0.3, 'sine', 80, 0.6, 0.22, { attack: 0.02, endFreq: 34 });
        break;
      case 'foul':
        sweep(t, 230, 110, 0.55, 0.1, 1800, 500);
        tone(t, 'square', 90, 0.55, 0.08, { attack: 0.01, flat: true, rel: 0.05, lp: 600, endFreq: 70 });
        noise(t, 0.4, 'bandpass', 1200, 0.06, { q: 0.6, attack: 0.01, flat: true, rel: 0.05 });
        subDrop(t + 0.1, 0.5, 0.26);
        break;
      case 'split':
        sweep(t, 300, 1800, 0.55, 0.08, 600, 5000);
        sweep(t, 1800, 300, 0.55, 0.08, 5000, 600);
        subDrop(t + 0.55, 0.5, 0.26);
        tone(t + 0.55, 'sine', 1320, 0.3, 0.07, { attack: 0.003 });
        break;
      default:
    }
  }

  // The big call: kind is strike / double / turkey / spare / gutter / foul / split, look 0, 1 or 2.
  // Everything is over inside about two seconds.
  function call(kind, look) {
    const k = typeof kind === 'string' ? kind : '';
    if (!['strike', 'double', 'turkey', 'spare', 'gutter', 'foul', 'split'].includes(k)) return;
    const lk = Math.round(clamp(num(look, 0), 0, 2));
    const t = begin('call', 2.2, true);
    if (t < 0) return;
    if (lk === 1) callArcade(k, t);
    else if (lk === 2) callSynth(k, t);
    else callMechanical(k, t);
  }

  // The match won: three bright bells climbing, the last one left to ring. Under two seconds.
  function win() {
    const t = begin('win', 2.2, true);
    if (t < 0) return;
    bellStrike(t, 880, 0.11, 0.7, 5);
    bellStrike(t + 0.16, 1108, 0.11, 0.7, 5);
    bellStrike(t + 0.32, 1320, 0.14, 1.6, 7);
    bellStrike(t + 0.32, 1760, 0.06, 1.2, 3);
  }

  // The match lost: short and plain. Two soft wooden mallet notes falling a fourth.
  function lose() {
    const t = begin('lose', 1.2, true);
    if (t < 0) return;
    for (const [dt, f, gn] of [
      [0, 262, 0.2],
      [0.24, 196, 0.22],
    ]) {
      tone(t + dt, 'sine', f, 0.5, gn, { attack: 0.004 });
      tone(t + dt, 'sine', f * 2, 0.18, gn * 0.2, { attack: 0.003 });
      tone(t + dt, 'sine', f * 4.1, 0.05, gn * 0.2, { attack: 0.002 });
      noise(t + dt, 0.015, 'bandpass', 900, gn * 0.25, { q: 0.9 });
    }
  }

  return {
    rolling,
    quiet,
    release: guard(release),
    hit: guard(hit),
    clack: guard(clack),
    wall: guard(wall),
    fall: guard(fall),
    gutter: guard(gutter),
    pit: guard(pit),
    cycle: guard(cycle),
    returnBall: guard(returnBall),
    buzzer: guard(buzzer),
    call: guard(call),
    pick: guard(pick),
    win: guard(win),
    lose: guard(lose),
  };
}
