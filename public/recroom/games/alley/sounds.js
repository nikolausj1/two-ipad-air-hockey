// Alley roller sound: Web Audio only. Recorded sounds where one was picked by ear on 2026-12-24
// (sounds/SOURCES.md), computed ones elsewhere and while a recording is still loading. A few calls
// with no pick of their own borrow a picked recording, softer, duller or slower, so that real and
// computed knocks are not mixed.
//
//   const sounds = createAlleySounds(audio);   // audio = the shell's createAudio()
//   sounds.rolling(speed01, far01);             // every frame while a ball rolls
//   sounds.clack(0.7);  sounds.bell('hundred');
//
// Plays into audio.output ({ ctx, out } or null until the shell has unlocked sound; the Sound
// toggle sits after `out`, so nothing here checks it). While output is null every call is a
// silent no-op, and nothing here ever throws. Each computed sound is built from two or three layers
// (a transient, a body resonance, a tail) so it reads as a material rather than a blip. Pure ES
// module: it imports the balls' timing plan and the recording player, no DOM access.

import { loadPlan } from './load.js';
import { createRecordings, slope } from '../../recordings.js';

// `gain` is the loudness each was picked at; a call's `share` scales it for the hit at hand.
const RECORDED = {
  roll: { src: 'skee/roll', gain: 0.261, start: 0 },
  load: { src: 'skee/load', gain: 0.232 },
  thump: { src: 'skee/thump', takes: 4, gain: 0.649 },
  ring: { src: 'skee/ring', takes: 4, gain: 0.479 },
  drop: { src: 'skee/drop', gain: 0.2 },
  knock: { src: 'skee/knock', gain: 0.197 },
  coin: { src: 'skee/coin', gain: 0.351, bend: 0 },
  ratchet: { src: 'skee/ratchet', gain: 0.0773, bend: 0 },
  lever: { src: 'skee/lever', gain: 0.0953 },
  bell: { src: 'skee/bell', gain: 0.577, bend: 0 },
  net: { src: 'hoops/net', gain: 0.217 },
};

// The ratchet recording is one whole pull with its clicks at 0.08, 0.13, 0.19 and 0.23 s. Each of the
// lever's six notches plays the next click ([from, seconds, rate, share]), so a pull at normal speed
// sounds as recorded and a slow one clicks on. The second is the soft one, turned up a little.
const NOTCH = [
  [0.076, 0.054, 1, 1],
  [0.13, 0.06, 1, 1.5],
  [0.19, 0.038, 1, 1],
  [0.229, 0.047, 1, 1],
  [0.076, 0.054, 0.97, 1],
  [0.19, 0.038, 0.97, 1],
];
const CLICK = NOTCH[2]; // one click alone

// Borrowed pieces have no picked loudness: these shares bring each to its computed sound's level,
// measured. The ones that are a function follow the strength of the hit.
const setShare = (L) => 0.31 + 0.59 * L;
const landShare = (L) => 0.87 * Math.pow(L, 0.47);
const railShare = (L) => 0.376 * Math.pow(L, 0.485);
const netShare = (L) => 0.09 + 0.19 * L;
const GUTTER_SHARE = 0.205;
const BACK_SHARE = 0.3; // the roll home and its knock
const DOWN_SHARE = 0.59; // the same, into the chute
const PICK_SHARE = 0.235;
// The bell with more strikes in it is turned down to stay at the computed one's level.
const WINNER_SHARE = 0.95;

const FLOOR = 0.0001; // never ramp an exponential to 0
const MAX_EVENTS = 12; // short sounds alive at once; past this a new one is dropped
const MAX_EVENTS_HARD = 16; // bells and the loser's figure may use the last few slots
const RUMBLE_START = 0.05; // a rumble starts only above this; it stops below 0.02
const MIN_GAP = 0.025; // the same sound is not started twice within 25 ms (ctx seconds)
const MAX_RUMBLE = 6;
const RUMBLE_STALE_MS = 120;

// Inharmonic bell partials (ratio to the prime, weight, decay share): a strike tone with a
// hum below it, a minor-third tierce and the odd upper partials that make a struck bell
// sound like metal instead of an organ.
const BELL_PARTIALS = [
  [0.5, 0.5, 1.0],
  [1.0, 1.0, 0.9],
  [1.183, 0.6, 0.7],
  [1.506, 0.5, 0.5],
  [2.0, 0.7, 0.45],
  [2.514, 0.3, 0.3],
  [2.662, 0.25, 0.25],
  [3.3, 0.12, 0.15],
  [4.25, 0.1, 0.1],
];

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

export function createAlleySounds(audio) {
  const rec = createRecordings(audio, RECORDED);
  let rollSince = null; // ctx time this roll began, for a caller that does not say how far the ball is
  let ctx = null;
  let out = null;
  let noiseBuf = null;
  let noiseCtx = null;
  const voiceEnds = []; // ctx end times of live short sounds
  const lastAt = {}; // per sound name: ctx time it last started
  const rumbles = new Map(); // id -> voice
  let watch = null; // interval that fades rumble voices nobody is feeding
  let roll = null; // the one standing voice of rolling(), or null while it is idle

  // Look up the output for this call. A new context (the shell rebuilt it) drops old state.
  function bind() {
    const o = audio && audio.output;
    if (!o || !o.ctx || !o.out) return false;
    if (o.ctx !== ctx) {
      ctx = o.ctx;
      rumbles.clear();
      roll = null; // its graph belongs to the old context
      voiceEnds.length = 0;
      noiseBuf = null;
    }
    out = o.out;
    if (!noiseBuf || noiseCtx !== ctx) {
      // Built once: a second of white noise that every noise voice loops over.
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

  // gate + claim in one: the usual start of a short sound.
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

  // Gain envelope: linear attack from near zero, exponential decay back to near zero.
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

  // A pitched partial: osc -> (lowpass) -> gain -> out. opts: attack, endFreq, lp, type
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
    g.connect(out);
    src.start(t, Math.random() * 0.4);
    src.stop(t + d + 0.03);
    finish(src, f, g);
    return t + d;
  }

  // Many tiny noise ticks through ONE source and filter: `times` are offsets from t (s),
  // `gains` the peak of each. Cheap enough for a printer or a coiled spring.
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

  // One strike of a bell: inharmonic partials, each with its own decay, a faint beating twin
  // of the prime, and a hammer click. `partials` trims the list for rapid runs.
  function bellStrike(t, f0, gain, dur, partials) {
    const n = Math.min(partials, BELL_PARTIALS.length);
    for (let i = 0; i < n; i++) {
      const [ratio, w, share] = BELL_PARTIALS[i];
      tone(t, 'sine', f0 * ratio, Math.max(0.15, dur * share), gain * w, { attack: 0.0015 });
    }
    if (n > 1) tone(t, 'sine', f0 * 1.004, dur * 0.8, gain * 0.45, { attack: 0.0015 }); // slow beat
    noise(t, 0.012, 'bandpass', 4200, gain * 0.5, { q: 1.2 });
  }

  // --- the rolling ball -----------------------------------------------------------

  // A ball on cork is a low rumble: lowpassed noise whose brightness and loudness follow
  // speed, with a slow wobble underneath (the ball is never perfectly round).
  function makeRumble() {
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 120;
    lp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.value = 0;
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 40;
    const hg = ctx.createGain();
    hg.gain.value = 0;
    src.connect(lp);
    lp.connect(g);
    g.connect(out);
    hum.connect(hg);
    hg.connect(out);
    src.start(t, Math.random() * 0.4);
    hum.start(t);
    return { src, lp, g, hum, hg, level: 0, seen: Date.now(), dying: false };
  }

  function retire(id, v) {
    v.dying = true;
    rumbles.delete(id);
    try {
      const now = ctx.currentTime;
      v.g.gain.cancelScheduledValues(now);
      v.g.gain.setTargetAtTime(0, now, 0.04);
      v.hg.gain.cancelScheduledValues(now);
      v.hg.gain.setTargetAtTime(0, now, 0.04);
      v.src.stop(now + 0.35);
      v.hum.stop(now + 0.35);
    } catch {
      /* ignore */
    }
    finish(v.src, v.lp, v.g);
    finish(v.hum, v.hg);
  }

  function startWatch() {
    if (watch !== null || typeof setInterval !== 'function') return;
    watch = setInterval(() => {
      try {
        const now = Date.now();
        for (const [id, v] of Array.from(rumbles)) if (now - v.seen > RUMBLE_STALE_MS) retire(id, v);
        if (rumbles.size === 0) stopWatch();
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

  function rumble(id, level) {
    // The recorded roll is the whole sound of the ball: this one, made for under the computed roll, is out.
    const L = rec.has('roll') ? 0 : level01(level, 0);
    const key = String(id);
    let v = rumbles.get(key);
    if (L < 0.02) {
      if (v) retire(key, v); // a ball that has stopped is silent at once
      return;
    }
    if (!v) {
      // A ball hovering at the edge of silence does not start and stop a voice every frame.
      if (L < RUMBLE_START) return;
      if (rumbles.size >= MAX_RUMBLE) {
        // The quietest voice gives way (and if that is the newcomer, it is not started).
        let qId = null;
        let qL = L;
        for (const [oid, ov] of rumbles) {
          if (ov.level < qL) {
            qL = ov.level;
            qId = oid;
          }
        }
        if (qId === null) return;
        retire(qId, rumbles.get(qId));
      }
      v = makeRumble();
      rumbles.set(key, v);
    }
    v.level = L;
    v.seen = Date.now();
    const now = ctx.currentTime;
    v.g.gain.setTargetAtTime(0.03 + 0.26 * Math.pow(L, 1.4), now, 0.05);
    v.lp.frequency.setTargetAtTime(110 + 520 * L, now, 0.06);
    v.hum.frequency.setTargetAtTime(34 + 70 * L, now, 0.08);
    v.hg.gain.setTargetAtTime(0.02 + 0.1 * L, now, 0.06);
    startWatch();
  }

  function quiet() {
    for (const [id, v] of Array.from(rumbles)) retire(id, v);
    stopWatch();
  }

  // The ball rolling down the lane: ONE standing voice for the whole module, fed the speed of the
  // fastest ball (0 to 1) every frame. Looped noise into two parallel bands, a body (bandpass about
  // 300 Hz) and the wood (650 Hz up to a ceiling that rises with speed), a shared wobble gain moved
  // by two slow unrelated oscillators, then a master gain. Params are eased (setTargetAtTime) and
  // only touched when the level moved by more than 0.02; at 0 it eases out and is released.
  const ROLL_TC = 0.04;
  function rollParams(r, L) {
    const now = ctx.currentTime;
    // Set from an offline render: RMS about 0.035 at a slow roll and 0.08 flat out, most of it 650 Hz to 2.8 kHz.
    r.master.gain.setTargetAtTime(0.5 * Math.pow(L, 0.8), now, ROLL_TC);
    r.woodG.gain.setTargetAtTime(0.35 + 0.2 * L, now, ROLL_TC);
    r.woodLp.frequency.setTargetAtTime(1500 + 1300 * L, now, ROLL_TC);
    r.level = L;
  }

  function buildRoll() {
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const bodyBp = ctx.createBiquadFilter();
    bodyBp.type = 'bandpass';
    bodyBp.frequency.value = 300;
    bodyBp.Q.value = 0.5;
    const bodyG = ctx.createGain();
    bodyG.gain.value = 0.9;
    const woodHp = ctx.createBiquadFilter();
    woodHp.type = 'highpass';
    woodHp.frequency.value = 650;
    woodHp.Q.value = 0.7;
    const woodLp = ctx.createBiquadFilter();
    woodLp.type = 'lowpass';
    woodLp.frequency.value = 1500;
    woodLp.Q.value = 0.7;
    const woodG = ctx.createGain();
    woodG.gain.value = 0.35;
    const wob = ctx.createGain();
    wob.gain.value = 0.66;
    const master = ctx.createGain();
    master.gain.value = 0;
    const lfoA = ctx.createOscillator();
    lfoA.type = 'sine';
    lfoA.frequency.value = rand(1.1, 1.9);
    const lfoB = ctx.createOscillator();
    lfoB.type = 'sine';
    lfoB.frequency.value = rand(2.9, 4.6);
    const dA = ctx.createGain();
    dA.gain.value = 0.17;
    const dB = ctx.createGain();
    dB.gain.value = 0.17;
    src.connect(bodyBp);
    bodyBp.connect(bodyG);
    bodyG.connect(wob);
    src.connect(woodHp);
    woodHp.connect(woodLp);
    woodLp.connect(woodG);
    woodG.connect(wob);
    wob.connect(master);
    master.connect(out);
    lfoA.connect(dA);
    dA.connect(wob.gain);
    lfoB.connect(dB);
    dB.connect(wob.gain);
    src.start(now, Math.random() * 0.4);
    lfoA.start(now);
    lfoB.start(now);
    return { ctx, src, lfoA, lfoB, bodyBp, bodyG, woodHp, woodLp, woodG, wob, master, dA, dB, level: -1 };
  }

  // Release the voice. hard: silence and cut it now (quiet(), sound off); otherwise ease out in ~80 ms.
  function dropRoll(hard) {
    const r = roll;
    if (!r) return;
    roll = null;
    try {
      const now = r.ctx.currentTime;
      r.master.gain.cancelScheduledValues(now);
      if (hard) r.master.gain.setValueAtTime(0, now);
      else r.master.gain.setTargetAtTime(0, now, 0.02);
      const stopT = now + (hard ? 0.01 : 0.12);
      r.src.stop(stopT);
      r.lfoA.stop(stopT);
      r.lfoB.stop(stopT);
      if (hard) disconnectAll(r.master);
    } catch {
      /* ignore */
    }
    finish(r.src, r.bodyBp, r.bodyG, r.woodHp, r.woodLp, r.woodG, r.wob, r.master);
    finish(r.lfoA, r.dA);
    finish(r.lfoB, r.dB);
  }

  // `far`: where the ball is on the lane, 0 where it is let go to 1 at the ramp. The recording gets
  // softer and duller as the ball goes away.
  function rolling(level, far) {
    try {
      const L = level01(level, 0);
      if (!bind()) {
        dropRoll(true); // sound off: nothing keeps running
        rollSince = null;
        return;
      }
      if (L < 0.01) {
        rollSince = null;
        rec.roll('roll', { share: 0 });
        dropRoll(false);
        return;
      }
      if (rollSince === null) rollSince = ctx.currentTime;
      const u = level01(far, clamp((ctx.currentTime - rollSince) / 1.7, 0, 1));
      if (rec.roll('roll', { share: Math.pow(L / 0.6, 0.8) * (1 - 0.31 * u), hz: slope(9000, 1200, u) })) {
        dropRoll(false);
        return;
      }
      if (!roll) {
        if (L < 0.02) return;
        roll = buildRoll();
      }
      if (Math.abs(L - roll.level) > 0.02) rollParams(roll, L);
    } catch {
      /* a sound must never break the game */
    }
  }

  function quietAll() {
    rollSince = null;
    rec.quiet();
    try {
      dropRoll(true);
    } catch {
      /* ignore */
    }
    quietRumbles();
  }
  const quietRumbles = guard(quiet);

  // --- short sounds ---------------------------------------------------------------

  // The ball meets the ramp: a dull low thump (200 to 650 Hz, peak near 300, nothing above about
  // 1.3 kHz, a fast onset) and a soft low tail of 150 to 450 Hz that dies over 0.25 to 0.5 s.
  function thump(level) {
    const L = level01(level, 0.5);
    const t = begin('thump', 0.6);
    if (t < 0) return;
    if (rec.play('thump', { t, share: (0.2 + 0.4 * L) / 0.44 })) return;
    tone(t, 'sine', 300 * rand(0.97, 1.03), 0.14 + 0.06 * L, 0.2 + 0.4 * L, { endFreq: 235, attack: 0.003 });
    tone(t, 'sine', 470, 0.07, 0.04 + 0.12 * L, { endFreq: 380, attack: 0.003 });
    noise(t, 0.05, 'lowpass', 520, 0.04 + 0.1 * L, { q: 0.7, attack: 0.003 });
    tone(t + 0.01, 'sine', 230, 0.28 + 0.22 * L, 0.06 + 0.12 * L, { endFreq: 165, attack: 0.02 }); // the soft tail
  }

  // The ball comes down on the board by the cups: a dull knock centred 450 to 900 Hz, 20 dB down in
  // about 25 ms; a hard one also draws a quiet hollow answer from the plastic (damped partials, not
  // harmonic, 450 to 1900 Hz, up to 0.3 s). Nothing above 2.8 kHz.
  function land(level) {
    const L = level01(level, 0.5);
    const t = begin('land', 0.4);
    if (t < 0) return;
    if (rec.play('ring', { t, share: landShare(L), rate: 0.88, lp: 1800 + 2200 * L })) return;
    tone(t, 'sine', 650 * rand(0.96, 1.04), 0.08, 0.14 + 0.3 * L, { endFreq: 520, attack: 0.002 });
    tone(t, 'sine', 880, 0.05, 0.05 + 0.12 * L, { attack: 0.002 });
    noise(t, 0.04, 'bandpass', 700, 0.05 + 0.12 * L, { q: 0.8 });
    if (L > 0.5) {
      const g = 0.03 + 0.07 * L;
      const ta = t + 0.012;
      tone(ta, 'sine', 520 * rand(0.97, 1.03), 0.3, g, { attack: 0.004 });
      tone(ta, 'sine', 1070 * rand(0.97, 1.03), 0.2, g * 0.7, { attack: 0.004 });
      tone(ta, 'sine', 1730 * rand(0.97, 1.03), 0.11, g * 0.4, { attack: 0.004 });
    }
  }

  // A ball against a ring or cup lip: a dull, dry knock on moulded plastic. A damped body from about
  // 430 Hz (the biggest ring) to 950 Hz (the smallest cup), 20 dB down in 30 to 60 ms, a short
  // overtone under 1.9 kHz, a click of noise low-passed at or below 2.6 kHz, and for a hard hit one
  // quieter second knock as the wall flexes back. Nothing rings.
  function clack(level, size) {
    const L = level01(level, 0.5);
    const S = typeof size === 'number' && Number.isFinite(size) ? clamp(size, 0, 1) : 0.5;
    const t = begin('clack', 0.22);
    if (t < 0) return;
    // a cup is a little louder than the big ring, as it was
    if (rec.play('ring', { t, share: ((0.2 + 0.32 * L) / 0.392) * (1.2 - 0.4 * S), rate: 1 + (0.5 - S) * 0.16 })) return;
    const f0 = (950 - 520 * S) * rand(0.97, 1.03);
    const bodyLen = 0.1 + 0.08 * L; // 20 dB down at 30 to 55 ms
    const gn = 0.2 + 0.32 * L;
    tone(t, 'sine', f0, bodyLen, gn, { attack: 0.002, endFreq: f0 * 0.85 });
    tone(t, 'sine', f0 * 1.75 * rand(0.98, 1.02), bodyLen * 0.5, gn * 0.4, { attack: 0.002 }); // under 1.9 kHz
    noise(t, 0.01 + 0.014 * L, 'lowpass', 1400 + 1000 * L, 0.1 + 0.2 * L, { q: 0.7 });
    if (L > 0.6) {
      const t2 = t + rand(0.025, 0.045);
      const g2 = gn * (0.2 + 0.25 * (L - 0.6));
      tone(t2, 'sine', f0 * 0.85, 0.035, g2, { attack: 0.003, endFreq: f0 * 0.7 });
      noise(t2, 0.008, 'lowpass', 900, g2 * 0.35, { q: 0.7 });
    }
  }

  // One wooden ball on another: energy 900 to 1900 Hz (peak near 1.3 kHz), almost nothing above
  // 2.8 kHz, 20 dB down in about 17 ms, over within 70 ms. `gn` the loudness, `p` a pitch nudge.
  function woodKnock(t, gn, p) {
    tone(t, 'sine', 1300 * p, 0.056, gn * 0.8, { attack: 0.001 });
    tone(t, 'sine', 1750 * p, 0.04, gn * 0.3, { attack: 0.001 });
    tone(t, 'sine', 950 * p, 0.05, gn * 0.3, { attack: 0.001 });
    noise(t, 0.014, 'bandpass', 1500, gn * 0.45, { q: 0.9 });
  }

  function knock(level) {
    const L = level01(level, 0.5);
    const t = begin('knock', 0.09);
    if (t < 0) return;
    if (rec.play('knock', { t, share: (0.08 + 0.26 * L) / 0.236 })) return;
    woodKnock(t, 0.08 + 0.26 * L, rand(0.95, 1.05));
  }

  // The ball put down on the lane as it is let go: one hard short knock (a body near 350 Hz, a
  // harder part at 700 to 1900 Hz, a click of noise 300 Hz to 2.8 kHz; 20 dB down in about 20 ms),
  // then a lighter, brighter bounce 0.2 to 0.24 s later, a second, quieter one 0.15 s after that
  // for a hard drop, and none at all for a soft one.
  function set(level) {
    const L = level01(level, 0.5);
    const t = begin('set', 0.5);
    if (t < 0) return;
    if (rec.play('thump', { t, share: setShare(L), lp: 1400, rate: 1.1 })) return;
    const gn = 0.1 + 0.3 * L;
    tone(t, 'sine', 350 * rand(0.97, 1.03), 0.08, gn, { attack: 0.0015, endFreq: 300 });
    tone(t, 'sine', 750 * rand(0.97, 1.03), 0.065, gn * 0.6, { attack: 0.0015 });
    tone(t, 'sine', 1300 * rand(0.97, 1.03), 0.055, gn * 0.5, { attack: 0.0015 });
    tone(t, 'sine', 1900, 0.04, gn * 0.25, { attack: 0.0015 });
    noise(t, 0.04, 'bandpass', 1000, gn * 0.5, { q: 0.45, attack: 0.0015 });
    const bounce = (tb, g) => {
      tone(tb, 'sine', 1300 * rand(0.95, 1.05), 0.033, g, { attack: 0.001 });
      tone(tb, 'sine', 1750, 0.025, g * 0.5, { attack: 0.001 });
      noise(tb, 0.02, 'bandpass', 1400, g * 0.4, { q: 0.8, attack: 0.001 });
    };
    if (L >= 0.3) {
      const t1 = t + rand(0.2, 0.24);
      bounce(t1, gn * 0.5);
      if (L > 0.7) bounce(t1 + 0.15, gn * 0.25);
    }
  }

  // The perforation of a ticket strip torn across: ten to fourteen tiny crackles (2 to 4 ms, 2 to
  // 6 kHz, uneven) over about 140 ms and bunching toward the end, on a soft paper rasp (1 to 5 kHz,
  // fading), then a soft low flap (200 to 400 Hz, about 40 ms).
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

  // A plastic arcade push button: a microswitch tick near 2.5 kHz (2 to 3 ms) and a second, quieter
  // one 25 to 40 ms later as it lets go, on a small low plastic thock (about 300 Hz, 25 ms).
  function button() {
    const t = begin('button', 0.12);
    if (t < 0) return;
    tone(t, 'sine', 300, 0.07, 0.2, { attack: 0.003, endFreq: 240 });
    noise(t, 0.015, 'lowpass', 700, 0.05, { q: 0.7, attack: 0.003 });
    const click = (tc, g) => {
      noise(tc, 0.005, 'bandpass', 2500, g, { q: 2, attack: 0.0015 });
      tone(tc, 'sine', 2500, 0.005, g * 0.3, { attack: 0.0015 });
    };
    click(t, 0.7);
    click(t + rand(0.025, 0.04), 0.35);
  }

  // A ball against a side rail: a duller, lower tap with the rail's thin board humming.
  function rail(level) {
    const L = level01(level, 0.5);
    const t = begin('rail', 0.2);
    if (t < 0) return;
    if (rec.play('ring', { t, share: railShare(L), rate: 0.8, lp: 1600 })) return;
    tone(t, 'sine', 640, 0.04, 0.06 + 0.18 * L, { endFreq: 430, attack: 0.002, lp: 1400 });
    tone(t, 'sine', 185, 0.1, 0.06 + 0.2 * L, { endFreq: 150, attack: 0.003 });
    noise(t, 0.03, 'bandpass', 1300, 0.04 + 0.1 * L, { q: 1 });
  }

  // Into the netting: soft and ropey. A muffled thud, then rope fibres creaking.
  function net(level) {
    const L = level01(level, 0.5);
    const t = begin('net', 0.4);
    if (t < 0) return;
    if (rec.play('net', { t, share: netShare(L), lp: 3500 })) return;
    noise(t, 0.22, 'bandpass', 720, 0.08 + 0.18 * L, { q: 0.8, attack: 0.02, sweepTo: 320 });
    tone(t, 'sine', 140, 0.14, 0.05 + 0.12 * L, { endFreq: 90, attack: 0.012 });
    noiseTrain(t + 0.02, [0, 0.045, 0.1, 0.16], 0.03, 'bandpass', 1900, 6, [0.04, 0.03, 0.035, 0.02].map((x) => x * (0.5 + L)));
  }

  // A ball going down a hole: a hollow drop, then a second or so of muffled rolling away
  // underneath the board, with a soft bump at the end. Brighter for higher values.
  function drop(value) {
    const b = clamp(num(value, 30) / 100, 0, 1);
    const t = begin('drop', 1.7);
    if (t < 0) return;
    if (rec.play('drop', { t, share: 1, rate: 1 + (b - 0.4) * 0.15 })) return;
    tone(t, 'sine', 300 + 160 * b, 0.13, 0.22, { endFreq: 120 + 40 * b, attack: 0.004 });
    tone(t, 'triangle', 480 + 280 * b, 0.05, 0.05, { endFreq: 300, lp: 1500 });
    noise(t, 0.06, 'bandpass', 700 + 500 * b, 0.08, { q: 1 });
    // the roll away: lowpassed noise whose level wobbles as the ball crosses joints
    const roll = t + 0.1;
    const rd = 1.15;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1;
    lp.frequency.setValueAtTime(260 + 120 * b, roll);
    lp.frequency.linearRampToValueAtTime(110, roll + rd);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, roll);
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const wob = 0.65 + 0.35 * Math.abs(Math.sin(i * 1.9));
      g.gain.linearRampToValueAtTime(Math.max(FLOOR * 2, 0.2 * (1 - p) * wob), roll + rd * p);
    }
    g.gain.linearRampToValueAtTime(FLOOR, roll + rd + 0.05);
    src.connect(lp);
    lp.connect(g);
    g.connect(out);
    src.start(roll, Math.random() * 0.4);
    src.stop(roll + rd + 0.1);
    finish(src, lp, g);
    tone(roll, 'sine', 78, rd, 0.1, { endFreq: 52, attack: 0.05 });
    // it reaches the end of the return track
    tone(roll + rd, 'sine', 95, 0.12, 0.1, { endFreq: 55, attack: 0.004 });
  }

  // Into the gutter trough: no score, so no brightness at all, a short dull roll and a thud.
  function gutter() {
    const t = begin('gutter', 0.6);
    if (t < 0) return;
    if (rec.play('drop', { t, share: GUTTER_SHARE, rate: 0.82, lp: 1500 })) return;
    noise(t, 0.3, 'lowpass', 340, 0.16, { q: 0.9, attack: 0.03, sweepTo: 130 });
    tone(t, 'sine', 100, 0.3, 0.1, { endFreq: 58, attack: 0.03 });
    tone(t + 0.28, 'sine', 88, 0.14, 0.16, { endFreq: 50, attack: 0.004 });
    noise(t + 0.28, 0.05, 'lowpass', 500, 0.07, { q: 0.7 });
  }

  // A ball back down the lane to the rack: a rolling swell, then a wooden clunk into the others.
  function back() {
    const t = begin('back', 0.8);
    if (t < 0) return;
    if (rec.has('load') && rec.has('knock')) {
      rec.play('load', { t, share: BACK_SHARE, secs: 0.45, rise: 0.1, fall: 0.7, fade: 0.06, bright: [1500, 2600] });
      rec.play('knock', { t: t + 0.42, share: BACK_SHARE, rate: 0.92 });
      return;
    }
    noise(t, 0.4, 'lowpass', 160, 0.2, { q: 1, attack: 0.15, sweepTo: 420 });
    const tc = t + 0.42;
    tone(tc, 'sine', 150, 0.12, 0.2, { endFreq: 80, attack: 0.003 });
    tone(tc, 'sine', 1250, 0.04, 0.1, { attack: 0.002 });
    noise(tc, 0.012, 'highpass', 2500, 0.08);
  }

  // The score counter moving ten: a relay click, the armature pulling in and letting go.
  function tick() {
    const t = begin('tick', 0.08);
    if (t < 0) return;
    noise(t, 0.01, 'highpass', 2400, 0.14, { q: 0.8 });
    tone(t, 'square', 1350, 0.012, 0.035, { attack: 0.001, lp: 3000 });
    tone(t, 'triangle', 380, 0.03, 0.08, { endFreq: 260, attack: 0.001 });
    noise(t + 0.013, 0.008, 'bandpass', 3800, 0.06, { q: 1.5 }); // the release
  }

  // The recorded bell is three strikes, 0.48 s end to end, and then it rings out. 'hundred' is all
  // of it; 'fifty' the last strike alone; 'winner' the first two strikes' stretch and then all of it
  // (five strikes, evenly spaced); 'best' that stretch twice and then all of it (seven). False while
  // it is still loading.
  function recordedBell(kind) {
    if (!rec.has('bell')) return false;
    const runs = kind === 'best' ? 2 : kind === 'winner' ? 1 : 0;
    const t = begin('bell', runs * 0.48 + 3, true);
    if (t < 0) return true;
    // lp 0: a bell turned down stays bright
    if (kind === 'fifty') rec.play('bell', { t, share: 1, from: 0.48, lp: 0 });
    else {
      const share = runs === 1 ? WINNER_SHARE : 1;
      for (let i = 0; i < runs; i++) rec.play('bell', { t: t + i * 0.48, share, secs: 0.48, fade: 0.02, lp: 0 });
      rec.play('bell', { t: t + runs * 0.48, share, lp: 0 });
    }
    return true;
  }

  // The computed bell: 'hundred' (and 'fifty') one ring; 'winner' a run of rings that rings out;
  // 'best' a longer run. Rapid strikes use fewer partials so a run stays cheap.
  function bell(kind) {
    if (recordedBell(kind)) return;
    const f0 = 1480;
    if (kind === 'winner' || kind === 'best') {
      const rings = kind === 'best' ? 9 : 5;
      const gap = kind === 'best' ? 0.14 : 0.17;
      const tail = kind === 'best' ? 3.2 : 2.6;
      const t = begin('bell', rings * gap + tail, true);
      if (t < 0) return;
      for (let i = 0; i < rings; i++) {
        const last = i === rings - 1;
        bellStrike(t + i * gap, f0 * (last ? 1 : 1 + 0.002 * (i % 2)), last ? 0.14 : 0.1, last ? tail : 0.9, last ? 9 : 5);
      }
      return;
    }
    const t = begin('bell', 3, true);
    if (t < 0) return;
    bellStrike(t, f0, 0.14, 2.8, 9);
  }

  // The dime falling in: bright metal on the slot's metal edge, a second lower clink as it
  // lands on the coin box, then a tiny settle.
  function coin() {
    const t = begin('coin', 0.7);
    if (t < 0) return;
    if (rec.play('coin', { t, share: 1 })) return;
    for (const [f, gn, d] of [
      [3150, 0.1, 0.18],
      [4870, 0.07, 0.12],
      [6800, 0.04, 0.07],
    ]) {
      tone(t, 'sine', f, d, gn, { attack: 0.001 });
    }
    noise(t, 0.008, 'highpass', 5000, 0.07);
    const t2 = t + 0.1;
    for (const [f, gn, d] of [
      [1830, 0.1, 0.3],
      [2790, 0.06, 0.2],
      [3920, 0.03, 0.1],
    ]) {
      tone(t2, 'sine', f, d, gn, { attack: 0.001 });
    }
    tone(t2 + 0.06, 'sine', 560, 0.08, 0.05, { endFreq: 430 });
    noise(t2, 0.01, 'highpass', 4000, 0.05);
  }

  // A finger lifting the dime: tiny and thin.
  function coinPick() {
    const t = begin('coinPick', 0.1);
    if (t < 0) return;
    // one clink of the coin's recording
    if (rec.play('coin', { t, share: PICK_SHARE, from: 0.585, secs: 0.12, fade: 0.06, lp: 0 })) return;
    tone(t, 'sine', 4300, 0.04, 0.06, { attack: 0.001 });
    tone(t, 'sine', 6400, 0.025, 0.03, { attack: 0.001 });
    noise(t, 0.012, 'highpass', 5500, 0.07);
  }

  // One notch of the lever: a pawl dropping on a ratchet wheel, with a little spring ping. `step` is
  // the notch, 1 to 6; without one (the small ticket pops) it is a single click.
  function ratchet(step) {
    const t = begin('ratchet', 0.1);
    if (t < 0) return;
    const [from, secs, rate, share] = NOTCH[step - 1] || CLICK;
    if (rec.play('ratchet', { t, share, from, secs, rate, fade: 0.008 })) return;
    noise(t, 0.012, 'bandpass', 1700, 0.24, { q: 3 });
    tone(t, 'square', 880, 0.012, 0.06, { attack: 0.001, lp: 2200 });
    tone(t, 'triangle', 300, 0.035, 0.16, { endFreq: 210, attack: 0.001 });
    tone(t + 0.008, 'sine', 2350, 0.05, 0.02, { attack: 0.001 });
  }

  // The lever springing back: a quick spring rattle that speeds up, a boing, a thunk at the stop.
  function leverBack() {
    const t = begin('leverBack', 0.5);
    if (t < 0) return;
    if (rec.play('lever', { t, share: 1 })) return;
    const times = [];
    const gains = [];
    let at = 0;
    for (let i = 0; i < 8; i++) {
      times.push(at);
      gains.push(0.05 + 0.012 * i);
      at += 0.034 - i * 0.002;
    }
    noiseTrain(t, times, 0.012, 'bandpass', 2300, 4, gains);
    noise(t, 0.18, 'bandpass', 2100, 0.05, { q: 7, attack: 0.01, sweepTo: 620 });
    tone(t, 'triangle', 260, 0.2, 0.05, { endFreq: 150, attack: 0.01, lp: 1200 });
    const ts = t + 0.2;
    tone(ts, 'sine', 120, 0.11, 0.24, { endFreq: 58, attack: 0.003 });
    noise(ts, 0.03, 'lowpass', 650, 0.12, { q: 0.7 });
    tone(ts + 0.01, 'sine', 700, 0.12, 0.025, { endFreq: 560 }); // the spring shivers
  }

  // A wooden ball clattering into the chute and knocking the one before it. Pitch is nudged
  // each time so nine in a row do not sound like one sample.
  function ballDown() {
    const t = begin('ballDown', 0.4);
    if (t < 0) return;
    if (rec.has('load') && rec.has('knock')) {
      rec.play('load', { t, share: DOWN_SHARE, secs: 0.14, rise: 0.03, fade: 0.03, lp: 2600 });
      rec.play('knock', { t: t + 0.1, share: DOWN_SHARE });
      rec.play('knock', { t: t + 0.155, share: DOWN_SHARE * 0.5 }); // the ball in front is knocked on
      return;
    }
    const p = rand(0.92, 1.08);
    noise(t, 0.1, 'bandpass', 520 * p, 0.1, { q: 0.9, attack: 0.05 });
    const t1 = t + 0.1;
    tone(t1, 'sine', 190 * p, 0.1, 0.16, { endFreq: 130 * p, attack: 0.003 }); // the chute's hollow
    tone(t1, 'sine', 1500 * p, 0.04, 0.12, { attack: 0.001 });
    noise(t1, 0.012, 'highpass', 2800, 0.07);
    const t2 = t1 + 0.055; // the ball in front is knocked on
    tone(t2, 'sine', 1720 * p, 0.035, 0.07, { attack: 0.001 });
    tone(t2, 'sine', 240 * p, 0.07, 0.07, { endFreq: 170 * p });
  }

  // The balls let go at once: they roll down the chute, then knock home one after another. A
  // roll at 300 and 900 Hz is heard at once and swells to the first knock; the first ball hits the
  // stop (lower, heavier), each later one clacks on the ball ahead at plan.arrive[k], louder as the
  // run goes on (about half to full). After each of those a quieter rebound clack follows 28 to
  // 45 ms behind, so the whole is a dense rattle that builds; it ends dead.
  function ballsLoad(n) {
    const plan = loadPlan(n);
    const m = plan.arrive.length;
    if (!m) return;
    const t = begin('ballsLoad', plan.total / 1000 + 0.1, true);
    if (t < 0) return;
    // the recorded roll down the chute, and a recorded knock as each ball comes home
    if (rec.has('load') && rec.has('knock')) {
      rec.play('load', { t, share: 0.8, secs: 0.67, rise: 0.06, fall: 0.55, fade: 0.12, bright: [9000, 1200] });
      for (const ms of plan.arrive) rec.play('knock', { t: t + ms / 1000, share: 1.9 * rand(0.88, 1.05), rate: rand(0.95, 1.05) });
      return;
    }
    const at = plan.arrive.map((ms) => t + ms / 1000);
    const lastAt = at[m - 1];
    const stopAt = lastAt + 0.06;

    // One rolling band: noise -> bandpass -> wobble -> envelope -> out. The wobble is an LFO
    // (balls rolling over board joints) that speeds up as the balls gather pace.
    function rollLayer(freq, q, peak, rate0, rate1) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = freq;
      bp.Q.value = q;
      const wob = ctx.createGain();
      wob.gain.value = 0.65;
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(rate0, t);
      lfo.frequency.linearRampToValueAtTime(rate1, at[0]);
      const depth = ctx.createGain();
      depth.gain.value = 0.35;
      const g = ctx.createGain();
      // Heard from the moment the lever goes (the balls are already moving), swelling to the first knock.
      g.gain.setValueAtTime(FLOOR, t);
      g.gain.linearRampToValueAtTime(0.3 * peak, t + 0.06);
      g.gain.linearRampToValueAtTime(peak, at[0]);
      let lvl = peak;
      for (let k = 1; k < m; k++) {
        // each ball that stops takes its share away; the last knock leaves a little, then ends
        const left = (m - 1 - k) / (m - 1);
        g.gain.setValueAtTime(lvl, at[k]);
        lvl = Math.max(FLOOR * 2, peak * (0.12 + 0.88 * left * left));
        g.gain.linearRampToValueAtTime(lvl, at[k] + 0.02);
      }
      g.gain.exponentialRampToValueAtTime(FLOOR, stopAt);
      src.connect(bp);
      bp.connect(wob);
      wob.connect(g);
      g.connect(out);
      lfo.connect(depth);
      depth.connect(wob.gain);
      src.start(t, Math.random() * 0.4);
      lfo.start(t);
      src.stop(stopAt + 0.03);
      lfo.stop(stopAt + 0.03);
      finish(src, bp, wob, g);
      finish(lfo, depth);
    }
    rollLayer(300, 0.6, 1.1, 5, 13); // the weight (an iPad's speaker gives little below 200)
    rollLayer(900, 0.8, 0.6, 4, 11); // the wood, where the measured roll is strongest

    for (let k = 0; k < m; k++) {
      const p = rand(0.92, 1.08);
      const a = at[k];
      if (k === 0) {
        // the first ball hits the stop: lower and heavier
        tone(a, 'sine', 150 * p, 0.09, 0.4, { attack: 0.002, endFreq: 100 * p });
        tone(a, 'sine', 420 * p, 0.05, 0.2, { attack: 0.002 });
        noise(a, 0.02, 'bandpass', 1500, 0.18, { q: 0.8 });
        continue;
      }
      // ball on ball: louder as the run goes on, about half to full
      const amp = (m > 1 ? 0.5 + 0.5 * (k / (m - 1)) : 1) * rand(0.88, 1);
      woodKnock(a, 0.3 * amp, p);
      // the rebound: one or two quieter clacks right behind it (0.25 to 0.5 of the knock);
      // the very last has one only, so nothing is left after about 80 ms
      const rebounds = k === m - 1 ? 1 : rand(0, 1) < 0.5 ? 1 : 2;
      for (let r = 0; r < rebounds; r++) {
        const tr = a + (r ? rand(0.036, 0.045) : rand(0.028, 0.034));
        const g = 0.3 * amp * rand(0.25, 0.5);
        tone(tr, 'sine', 1300 * p * rand(0.95, 1.05), 0.03, g * 0.8, { attack: 0.001 });
        noise(tr, 0.01, 'bandpass', 1500, g * 0.45, { q: 0.9 });
      }
    }
  }

  // One ticket's worth of printer: a motor buzz and a rapid chatter of print-head ticks,
  // then the tear click.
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

  // The result for the player who did not win: short and plain. Two soft mallet notes
  // falling a fourth, no jingle.
  function lose() {
    const t = begin('lose', 1.2, true);
    if (t < 0) return;
    for (const [dt, f, gn] of [
      [0, 262, 0.2],
      [0.22, 196, 0.22],
    ]) {
      tone(t + dt, 'sine', f, 0.55, gn, { attack: 0.004 });
      tone(t + dt, 'sine', f * 4, 0.08, gn * 0.25, { attack: 0.002 }); // the mallet's tip
      tone(t + dt, 'sine', f * 2, 0.2, gn * 0.15);
    }
  }

  return {
    rumble: guard(rumble),
    quiet: quietAll,
    rolling,
    set: guard(set),
    tear: guard(tear),
    button: guard(button),
    thump: guard(thump),
    land: guard(land),
    clack: guard(clack),
    knock: guard(knock),
    rail: guard(rail),
    net: guard(net),
    drop: guard(drop),
    gutter: guard(gutter),
    back: guard(back),
    tick: guard(tick),
    bell: guard(bell),
    coin: guard(coin),
    coinPick: guard(coinPick),
    ratchet: guard(ratchet),
    leverBack: guard(leverBack),
    ballDown: guard(ballDown),
    ballsLoad: guard(ballsLoad),
    ticket: guard(ticket),
    lose: guard(lose),
  };
}
