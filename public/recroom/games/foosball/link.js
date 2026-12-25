// Foosball: the match as one device plays it, alone or with another one. No DOM, no clock of its own (every
// call is given `now`, ms), so tools/recroom-foosball-duo-test.mjs plays two of them over a bad link.
// See docs/rec-room/CONTRACT-foosball.md sections 7 and 12.
//
// Time is counted in BEATS of 1/240 s (two steps of the sim). A hand's wish is noted for each beat, in whole
// numbers, so the same beats with the same wishes give the same match on both devices.
//
// TWO DEVICES. The host runs the match. The match itself (`sure`) goes only as far as the guest's hands are
// known; from there to this moment each device plays on by itself (`now`, the picture) with what it knows: its
// own hands exactly, the other's as they last were. News of the other's hands arrives a moment late, and then
// that moment is played again with it. So:
//   - a player's own rods and kicks answer at once on their own device, host or guest;
//   - the ball is at the same place at the same moment on both screens;
//   - a kick is judged by when it was made, not by when the host heard of it;
//   - goals, serves and the end come out of `sure` alone, so both devices tell the same story.
// What a replay moves is slid to its new place over a few frames (SLIDE_MS).
//
// Messages:
//   s        host -> guest  (fast lane) { ep, q, b, B, k, hold, e, d, st, hh, ev, gt }
//              ep  the match: a number that only grows        q   counts the messages of a match
//              st  `sure`, whole, at beat b                   B   the host's own beat, with its fraction
//              k   changes whenever the beats stood still     hold  why they stand now ('' while they run)
//              hh  the host's hands from beat b to B          e, d  the newest `w` heard, and how long ago, ms
//              ev  [[number, beat, event]...] what `sure` told and the guest has not said it has
//              gc  the guest has said that its result card is up
//   input    guest -> host  (fast lane) { p, ep, w, k, to, h, a, ok, c }
//              p   names the guest's page: another one has another clock
//              h   the guest's hands up to beat `to`, the last KEEP beats of them: a lost message is no loss
//              w   the guest's clock      a   the last event it has      ok  it can play (a picture, its player there)
//              c   the match whose result card it has shown
//   fbagain  guest -> host  { ep, o }  another match than `ep`, please. Said again until it comes. `o`: it was over
// A match that is over makes way for the next one only when both result cards have been up: a guest that was cut off at
// the last goal must still see how it ended, and get its tickets.
// Both fast messages also go out while nothing moves, ten a second: they are how each knows the other is there,
// and a guest that comes late, reloads or was cut off needs nothing more than the next `s`.

import { RODS, other } from './table.js';
import { createMatch, step } from './sim.js';

export const BEAT_MS = 1000 / 240;
const BEAT = 1 / 240;
const LONG_MS = 100; // a longer frame than this is a stall: the match loses the rest of it
const LATE = 36; // beats: the match does not wait longer than this for the guest's hands ...
const AHEAD = 72; // ... and a guest plays on alone no further than this past the last news
const KEEP = 24; // beats of hands in every `input`
const SEND_MS = 15; // both messages go at most this often
const IDLE_MS = 100; // and this often while nothing moves
const QUIET_MS = 700; // nothing heard for this long: the other one is not playing
const SLIDE_MS = 45; // a correction is slid away in about this
const SLIDE_MAX = 0.35; // m: a ball farther off than this is put in its place at once
const SAME = 24; // beats: two tellings of one touch are no farther apart than this
const OLD = 48; // beats: a touch that comes to light later than this is not sounded any more
const TRIP_KEEP_MS = 3000; // the quickest round trip of the last one to two of these sets the guest's clock
const READY_MS = 900; // play starts again this long after a wait in the middle of it
const LOGGED = 60; // events kept for a guest that has not said it has them

const SIDES = ['host', 'guest'];
const CONTACT = ['man', 'wall', 'post', 'stop'];
const copy = (s) => JSON.parse(JSON.stringify(s));
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Hands as eight whole numbers (0.1 mm and 0.001 rad), and back. */
export const pack = (want) => want.flatMap((w) => [Math.round(w.s * 1e4), Math.round(w.a * 1e3)]);
export const unpack = (l) => RODS.map((_, i) => ({ s: l[2 * i] / 1e4, a: l[2 * i + 1] / 1e3 }));
const HANG = [0, 0, 0, 0, 0, 0, 0, 0];
const good8 = (l) => Array.isArray(l) && l.length === 8 && l.every(num);
const alike = (a, b) => a.every((v, i) => v === b[i]);

/** One side's hands over the last beats: only the changes are kept. */
function createHistory() {
  let list = [[-1, HANG]]; // [beat, hands], oldest first
  return {
    get last() {
      return list[list.length - 1];
    },
    /** From `beat` on the hands are `v`. True if that is news. */
    add(beat, v) {
      const l = list[list.length - 1];
      if (alike(l[1], v)) return false;
      if (beat <= l[0]) l[1] = v;
      else list.push([beat, v]);
      return true;
    },
    at(beat) {
      let i = list.length - 1;
      while (i > 0 && list[i][0] > beat) i--;
      return list[i][1];
    },
    /** The hands from `beat` on, their state at it first. */
    from(beat) {
      const out = [[beat, this.at(beat)]];
      for (const e of list) if (e[0] > beat) out.push(e);
      return out;
    },
    set(l) {
      list = l;
    },
    /** Forget what was before `beat`. */
    drop(beat) {
      while (list.length > 1 && list[1][0] <= beat) list.shift();
    },
    /** Nothing after `beat` has happened. */
    cut(beat) {
      const v = this.at(beat);
      list = [[Math.min(beat, list[0][0]), v]];
    },
  };
}

/** What the view is given: the match a hair behind this moment, smooth between two beats. */
function createFilm() {
  const four = () => RODS.map(() => ({ s: 0, a: 0, vs: 0, va: 0 }));
  const was = { x: 0, y: 0, live: false, rods: { host: four(), guest: four() } };
  const shown = { ball: {}, rods: { host: four(), guest: four() } };
  return {
    shown,
    /** Before a beat is played. */
    note(s) {
      was.x = s.ball.x;
      was.y = s.ball.y;
      was.live = s.ball.live;
      for (const side of SIDES) s.rods[side].forEach((r, i) => ((was.rods[side][i].s = r.s), (was.rods[side][i].a = r.a)));
    },
    /** `k`: how far this moment is past the last beat, 0 to 1; `off`: corrections still sliding away. */
    draw(s, k, off) {
      const { ball, rods } = shown;
      Object.assign(shown, s, { ball, rods });
      Object.assign(ball, s.ball);
      if (s.ball.live && was.live) {
        ball.x = was.x + (s.ball.x - was.x) * k;
        ball.y = was.y + (s.ball.y - was.y) * k;
        if (off) {
          ball.x += off.x;
          ball.y += off.y;
        }
      }
      for (const side of SIDES) {
        s.rods[side].forEach((r, i) => {
          const p = was.rods[side][i];
          const o = off && off.rods[side][i];
          Object.assign(rods[side][i], r, { s: p.s + (r.s - p.s) * k + (o ? o.s : 0), a: p.a + (r.a - p.a) * k + (o ? o.a : 0) });
        });
      }
      return shown;
    },
  };
}

/** Each touch once, however often its moment is played again. */
function createEars() {
  let told = []; // { k, side, rod, man, x, beat }
  return (ev, beat, now) => {
    told = told.filter((e) => now - e.beat < 4 * SAME);
    if (now - beat > OLD) return false;
    const twin = told.some((e) => e.k === ev.k && Math.abs(e.beat - beat) <= SAME && (ev.k === 'wall' || ev.k === 'post' ? Math.hypot(e.x - ev.x, e.y - ev.y) < 0.12 : e.side === ev.side && e.rod === ev.rod && e.man === ev.man));
    if (!twin) told.push({ ...ev, beat });
    return !twin;
  };
}

/**
 * The match on one device that plays it alone.
 *   const solo = createSolo({ target, gap, hands: (state, t) => ({ host: [..], guest: [..] }) });
 *   solo.frame(now, held) -> events;  solo.draw() -> what the view is given;  solo.again();  solo.state
 */
export function createSolo({ target = 5, seed = 1, hands }) {
  let first = 'host';
  let s = createMatch({ target, first, seed });
  const film = createFilm();
  film.note(s);
  let clock = 0; // beats
  let done = 0;
  let last = null;
  return {
    get state() {
      return s;
    },
    get sure() {
      return s;
    },
    frame(now, held) {
      const ms = last === null ? 0 : clamp(now - last, 0, LONG_MS);
      last = now;
      if (held) return [];
      clock += ms / BEAT_MS;
      const out = [];
      while (done < Math.floor(clock)) {
        done++;
        const want = hands(s, now - (clock - done) * BEAT_MS);
        film.note(s);
        out.push(...step(s, BEAT, want));
      }
      return out;
    },
    draw: () => film.draw(s, clock - done, null),
    again(seedOf = seed + 1) {
      first = other(first);
      const { rods, want } = s;
      seed = seedOf;
      s = createMatch({ target, first, seed });
      Object.assign(s, { rods, want });
      film.note(s);
      return [{ k: 'new' }];
    },
  };
}

/**
 * The match on one of two devices.
 * @param {object} o
 * @param {'host'|'guest'} o.side
 * @param {number} o.target goals to win (the host's; a guest takes the host's from its state)
 * @param {number} [o.gap] metres of table under the seam (the host's)
 * @param {(msg: object) => any} o.send
 * @param {(state: object, t: number) => {s: number, a: number}[]} o.hands this device's hands at the time `t`
 * @param {() => number|null} [o.rtt] the link's own idea of a round trip, ms, until there is a better one
 * @param {() => number} [o.stamp] a number that grows from one page to the next (Date.now)
 */
export function createLink({ side, target = 5, gap = 0, send, hands, rtt, stamp = Date.now, seed = 1 }) {
  const host = side === 'host';
  const them = other(side);
  let first = 'host';
  const fresh = () => createMatch({ target, first, gap, seed: (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0 || 1) });
  let sure = fresh(); // the match itself ...
  let sureAt = 0; // ... at this beat
  let live = copy(sure); // and as it is on this screen ...
  let liveAt = 0; // ... at this one
  const film = createFilm();
  film.note(live);
  const hist = { host: createHistory(), guest: createHistory() };
  const hear = createEars();
  const off = { x: 0, y: 0, rods: { host: RODS.map(() => ({ s: 0, a: 0 })), guest: RODS.map(() => ({ s: 0, a: 0 })) } };

  let ep = host ? stamp() : 0;
  let clock = 0; // beats, with the fraction
  let handsAt = 0; // this device's hands are noted up to this beat
  let theirsAt = 0; // host: the guest's hands are known up to this one
  let stop = host ? stamp() : -1; // `k`: how often the beats have stood still
  let lastFrame = null;
  let replay = false; // news of the other's hands: play the last moments again
  let queue = []; // events to give out with the next frame

  let present = false;
  let ready = false;
  let away = false;
  let stopped = false;
  let theyOk = false; // host: the guest says it can play
  let theirHold = 'peer'; // guest: why the host's match stands
  let heardAt = -1e9;
  let heldSince = -1e9; // host: when this wait began
  let was = true; // held at the last frame
  let resumeAt = 0;

  let seq = 0;
  let theirSeq = -1;
  let sentAt = -1e9;
  const page = Math.floor(Math.random() * 1e9);
  let theirPage = null;
  let theirW = null; // host: the newest `w` ...
  let theirWAt = 0; // ... and when it came
  let theirK = -1; // guest hands belong to this run of beats
  let log = []; // host: [number, beat, event]
  let logged = 0;
  let had = 0; // host: the guest has the events up to this one; guest: this device has
  let knows = false; // guest: a match has come
  let cold = false;
  let againFor = 0;
  let againOver = false; // the match was over when it was asked for
  let myCard = 0; // the match whose result card has been up here ...
  let theirCard = 0; // ... and, host: there
  let againAt = -1e9;
  let nextGap = null;
  // guest: the clock
  let offset = null; // beats: the host's beat is offset + now / BEAT_MS
  let aim = 0;
  const quick = [{ trip: Infinity, offset: 0 }, { trip: Infinity, offset: 0 }];
  let quickAt = 0;
  const stats = { sent: 0, got: 0, replays: 0, beats: 0, moved: 0, jumps: 0, late: 0, trip: null };

  /** Why nothing moves on this device: 'stop' (held here), 'peer', 'ready' (about to go on), or ''. */
  function why(now) {
    if (!ready || away) return 'stop';
    if (!present || now - heardAt > QUIET_MS) return 'peer';
    if (stopped) return 'stop';
    if (host) return !theyOk ? 'peer' : now < resumeAt ? 'ready' : '';
    return !knows ? 'peer' : theirHold === 'peer' ? 'peer' : theirHold;
  }
  let hold = 'peer';

  // ---- playing on --------------------------------------------------------------------------------------

  const wishes = (beat) => ({ host: unpack(hist.host.at(beat)), guest: unpack(hist.guest.at(beat)) });
  /** One beat of the picture; its touches are heard, its goals are not. */
  function playOn() {
    liveAt++;
    film.note(live);
    stats.beats++;
    for (const ev of step(live, BEAT, wishes(liveAt))) if (CONTACT.includes(ev.k) && hear(ev, liveAt, Math.floor(clock))) queue.push(ev);
  }
  /** The picture again from `sure`, with all that is known now. What moves by it is slid there. */
  function playAgain() {
    replay = false;
    stats.replays++;
    const old = live;
    const to = Math.max(liveAt, sureAt);
    live = copy(sure);
    liveAt = sureAt;
    film.note(live);
    while (liveAt < to) playOn();
    if (old.ball.live && live.ball.live && old.phase === live.phase) {
      const dx = old.ball.x - live.ball.x;
      const dy = old.ball.y - live.ball.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-5) stats.moved = Math.max(stats.moved, d);
      off.x += dx;
      off.y += dy;
      if (Math.hypot(off.x, off.y) > SLIDE_MAX) {
        off.x = off.y = 0;
        stats.jumps++;
      }
    } else off.x = off.y = 0;
    for (const sd of SIDES) {
      live.rods[sd].forEach((r, i) => {
        const o = off.rods[sd][i];
        o.s += old.rods[sd][i].s - r.s;
        o.a += old.rods[sd][i].a - r.a;
      });
    }
  }
  function ease(ms) {
    const k = Math.exp(-ms / SLIDE_MS);
    off.x *= k;
    off.y *= k;
    for (const sd of SIDES) for (const o of off.rods[sd]) ((o.s *= k), (o.a *= k));
  }
  const noSlide = () => {
    off.x = off.y = 0;
    for (const sd of SIDES) for (const o of off.rods[sd]) o.s = o.a = 0;
  };

  /** Host: the match itself, as far as the guest's hands are known. */
  function settle() {
    const to = Math.min(liveAt, Math.max(theirsAt, Math.floor(clock) - LATE));
    if (to > theirsAt && to > sureAt) stats.late++;
    while (sureAt < to) {
      sureAt++;
      for (const ev of step(sure, BEAT, wishes(sureAt))) {
        log.push([++logged, sureAt, ev]);
        if (!CONTACT.includes(ev.k) || hear(ev, sureAt, Math.floor(clock))) queue.push(ev);
      }
    }
    log = log.filter((e) => e[0] > had).slice(-LOGGED);
    hist.host.drop(sureAt);
    hist.guest.drop(sureAt);
  }

  /** Host: may another match take this one's place? */
  const mayGo = () => sure.phase !== 'over' || (myCard === ep && theirCard === ep);

  function newMatch() {
    const { rods, want } = sure;
    first = other(first);
    if (nextGap !== null) gap = nextGap;
    nextGap = null;
    sure = fresh();
    Object.assign(sure, { rods, want });
    ep = Math.max(ep + 1, stamp());
    sureAt = liveAt;
    live = copy(sure);
    film.note(live);
    noSlide();
    seq = 0;
    log = [];
    queue.push({ k: 'new' });
  }

  // ---- what is said ------------------------------------------------------------------------------------

  function tell(now) {
    sentAt = now;
    stats.sent++;
    if (host) {
      send({ t: 's', ep, q: ++seq, b: sureAt, B: Math.round(clock * 100) / 100, k: stop, hold, e: theirW, d: theirW === null ? 0 : Math.round((now - theirWAt) * 10) / 10, st: copy(sure), hh: hist.host.from(sureAt), ev: log.slice(), gc: theirCard === ep ? 1 : 0 });
    } else {
      send({ t: 'input', p: page, ep, w: Math.round(now * 10) / 10, k: stop, to: handsAt, h: hist.guest.from(handsAt - KEEP), a: had, ok: ready && !away ? 1 : 0, c: myCard });
    }
  }

  /** Host: the guest's hands. */
  function takeInput(m, now) {
    if (!num(m.w) || !num(m.to) || !Array.isArray(m.h)) return;
    if (m.p !== theirPage) {
      theirPage = m.p;
      theirW = null;
      theirK = -1;
    }
    if (theirW !== null && m.w <= theirW) return; // an older one, late
    heardAt = now;
    stats.got++;
    theirW = m.w;
    theirWAt = now;
    theyOk = !!m.ok;
    if (num(m.c)) theirCard = m.c;
    if (m.ep === ep && num(m.a)) had = Math.max(had, m.a);
    if (m.k !== stop) return; // hands of before the beats stood still
    if (theirK !== stop) {
      theirK = stop;
      theirsAt = Math.min(theirsAt, sureAt);
      hist.guest.cut(sureAt);
    }
    if (m.to <= theirsAt) return;
    let news = false;
    for (const e of m.h) {
      if (!Array.isArray(e) || !num(e[0]) || !good8(e[1]) || (e[0] <= theirsAt && e !== m.h[0])) continue;
      if (e === m.h[0] && e[0] <= theirsAt) continue; // known already
      // What comes too late for its own beat counts from the next one.
      news = hist.guest.add(Math.max(e[0], sureAt + 1), e[1]) || news;
    }
    theirsAt = Math.min(m.to, Math.floor(clock) + 4);
    if (news) replay = true;
  }

  /** Guest: the match. */
  function takeState(m, now) {
    if (!num(m.ep) || m.ep < ep || !num(m.q) || !num(m.b) || !num(m.B) || !m.st || !m.st.ball || !Array.isArray(m.hh) || !Array.isArray(m.ev)) return;
    const other_ = m.ep > ep;
    if (!other_ && m.q <= theirSeq) return; // an older one, late
    heardAt = now;
    stats.got++;
    theirSeq = m.q;
    // The host's beat now: this message was half a round trip on its way.
    let trip = num(m.e) ? Math.max(0, now - m.e - m.d) : NaN;
    if (!num(trip)) {
      const r = rtt ? Number(rtt() ?? NaN) : NaN;
      trip = 1e4 + (num(r) ? clamp(r, 0, 1500) : 20); // good enough until the first real one
    }
    const guess = m.B + (m.hold ? 0 : (trip % 1e4) / 2 / BEAT_MS) - now / BEAT_MS;
    const cut = m.k !== stop;
    if (cut || now - quickAt > TRIP_KEEP_MS) {
      quickAt = now;
      Object.assign(quick[1], cut ? { trip: Infinity } : quick[0]);
      quick[0].trip = Infinity;
    }
    if (trip <= quick[0].trip) Object.assign(quick[0], { trip, offset: guess });
    const best = quick[1].trip < quick[0].trip ? quick[1] : quick[0];
    aim = m.hold ? guess : best.offset;
    stats.trip = best.trip % 1e4;
    if (cut) {
      // The beats stood still: this device's own go back to the host's.
      stop = m.k;
      offset = aim;
      clock = m.hold ? m.B : offset + now / BEAT_MS;
      const v = hist.guest.last[1];
      hist.guest.set([[Math.floor(m.b) - 1, v]]);
      handsAt = liveAt = Math.floor(clock);
    }
    theirHold = m.hold || '';
    if (other_) {
      ep = m.ep;
      cold = !knows && m.st.phase === 'over' && !!m.gc;
      had = 0;
      noSlide();
      queue.push({ k: 'new' });
      if (againFor && ep > againFor) againFor = 0;
      liveAt = Math.max(m.b, Math.floor(clock));
    }
    if (!knows) had = m.ev.reduce((h, e) => Math.max(h, e[0]), 0); // what was before this page is no news
    knows = true;
    sure = m.st;
    sureAt = m.b;
    gap = sure.gap;
    hist.host.set(m.hh.filter((e) => Array.isArray(e) && good8(e[1])));
    if (!hist.host.last) hist.host.set([[sureAt, HANG]]);
    hist.guest.drop(Math.min(sureAt, handsAt - KEEP));
    for (const [n, beat, ev] of m.ev) {
      if (n <= had) continue;
      had = n;
      if (!CONTACT.includes(ev.k) || hear(ev, beat, Math.floor(clock))) queue.push(ev);
    }
    replay = true;
  }

  return {
    side,
    stats,
    /** The match itself: its score, phase and winner are the ones that count. */
    get sure() {
      return sure;
    },
    /** The match as it is on this screen now. */
    get state() {
      return live;
    },
    get ep() {
      return ep;
    },
    get gap() {
      return gap;
    },
    get clock() {
      return clock;
    },
    get why() {
      return hold;
    },
    get held() {
      return hold !== '';
    },
    /** This guest's page was loaded again after its result card had been up: its tickets were paid. */
    get cold() {
      return cold;
    },
    /** This device has asked for another match and still waits for it. */
    get asked() {
      return againFor > 0 && againFor === ep;
    },

    setReady(on) {
      ready = !!on;
    },
    /** This device's player is away. The other one is told at once: this may be the page's last moment awake. */
    setAway(on, now) {
      if (away === !!on) return;
      away = !!on;
      if (present && num(now)) {
        hold = why(now);
        tell(now);
      }
    },
    setStopped(on) {
      stopped = !!on;
    },
    /** Host: the seam has changed. Before the first serve the table changes with it, else at the next match. */
    setGap(m) {
      if (!host || m === gap) return void (nextGap = null);
      if (sure.n > 0) return void (nextGap = m);
      gap = m;
      sure = createMatch({ target, first, gap, seed });
      live = copy(sure);
      sureAt = liveAt;
      film.note(live);
    },
    peer(on, now) {
      if (on === present) return;
      present = on;
      theirW = null; // it may be another page, with another clock
      theyOk = false;
      if (!on) heardAt = -1e9;
      else if (num(now)) tell(now);
    },
    /** This device's result card is up. The other one is told at once. */
    setCard(now) {
      if (myCard === ep) return;
      myCard = ep;
      if (!host && present) tell(now);
    },
    /** Host: false while the match is over and the guest is away or has not had its card. A guest may always ask. */
    get canAgain() {
      return !host || (mayGo() && (sure.phase !== 'over' || present));
    },
    /** Another match: the host starts it, a guest asks until it comes. Returns whether it is on its way. */
    again(now) {
      if (!this.canAgain) return false;
      if (host) {
        newMatch();
        return true;
      }
      againFor = ep;
      againOver = sure.phase === 'over';
      againAt = now;
      send({ t: 'fbagain', ep, o: againOver ? 1 : 0 });
      return true;
    },

    /** One frame. Returns what happened, each thing once. */
    frame(now) {
      const gone = lastFrame === null ? 0 : Math.max(0, now - lastFrame);
      lastFrame = now;
      hold = why(now);
      const held = hold !== '';
      if (host) {
        if (held && !was) {
          stop++;
          heldSince = now;
        }
        if (!held && was) {
          stop++;
          // After a real wait in the middle of play nobody is ready for the ball at once.
          if (now - heldSince > QUIET_MS && sure.phase === 'play' && resumeAt < heldSince) {
            resumeAt = now + READY_MS;
            hold = 'ready';
          }
        }
        if (hold === '' && gone > LONG_MS) stop++; // a stall: the guest's clock must not run on through it
        if (hold === '') clock += Math.min(gone, LONG_MS) / BEAT_MS;
      } else if (!held && offset !== null) {
        // The clock follows the host's, a little faster or slower and never back.
        const miss = aim - offset;
        offset += Math.abs(miss) > 12 ? miss : clamp(miss, -0.04 * (gone / BEAT_MS), 0.04 * (gone / BEAT_MS));
        clock = Math.max(clock, offset + now / BEAT_MS);
      }
      was = hold !== '';

      if (hold === '') {
        if (host) settle();
        if (replay) playAgain();
        const upTo = Math.floor(clock);
        if (upTo - handsAt > 2 * AHEAD) handsAt = upTo - 2 * AHEAD;
        while (handsAt < upTo) {
          handsAt++;
          hist[side].add(handsAt, pack(hands(live, now - (clock - handsAt) * BEAT_MS)));
          if (liveAt < handsAt && (host || liveAt < sureAt + AHEAD)) playOn();
        }
        while (liveAt < upTo && (host || liveAt < sureAt + AHEAD)) playOn();
        if (host) settle();
      } else if (replay && !host) playAgain();
      ease(gone);

      if (present && now - sentAt >= (hold === '' && sure.phase !== 'over' ? SEND_MS : IDLE_MS)) tell(now);
      if (againFor && !againOver && sure.phase === 'over') againFor = 0; // it ended by itself: the card comes first
      if (againFor && againFor === ep && present && now - againAt > 500) {
        againAt = now;
        send({ t: 'fbagain', ep, o: againOver ? 1 : 0 });
      }
      const out = queue;
      queue = [];
      return out;
    },

    receive(m, now) {
      if (!m) return;
      if (m.t === 'input' && host) takeInput(m, now);
      else if (m.t === 's' && !host) takeState(m, now);
      else if (m.t === 'fbagain' && host && m.ep === ep && mayGo() && (m.o || sure.phase !== 'over')) newMatch();
    },

    /** What the view is given: the picture, with the score that counts. */
    draw() {
      const s = film.draw(live, clamp(clock - liveAt, 0, 1), off);
      s.score = sure.score;
      s.target = sure.target;
      s.winner = sure.winner;
      if (s.phase === 'over' && sure.phase !== 'over') s.phase = 'goal';
      return s;
    },
    /** Host: say where the match is, now. */
    tell(now) {
      if (host) tell(now);
    },
  };
}
