// Ping Pong on two devices: this device's copy of the match and what it tells the other one.
// See docs/rec-room/CONTRACT-tabletennis.md section 6. No DOM, no clock of its own (every call is given
// `now`, ms), so tools/recroom-tabletennis-duo-test.mjs plays it with a fake link.
//
// The model. Both devices fly the ball; each strikes only for its own side, and the receiver's device
// alone calls the point (sim.js). So there is always exactly one device that may change the match next, and
// its word (a 'hit' or a 'point') is sent again until the other one has it or has answered it. How far a
// match has come is one number (`keyOf`): it only grows, so a late, doubled or reordered message is known
// for what it is.
//
// Messages:
//   ttev     both ways      { ep, w, at, ev }  a hit or a point of the sender's. `at` - ev.t is its age, `w` the
//                                  sender's clock
//   ttack    both ways      { ep, key } for a ttev, { ep, sq } for a state
//   state    host -> guest  { ep, sq, re, st }   the whole match: at each serve, a new match, a hello
//   input    both ways      { x, y, vx, vy, q, w }  the sender's paddle (fast lane: the newest is enough)
//   tthi     guest -> host  { q, d, pend }   "I am here": a new guest, or one back after a drop
//   ttask    host -> guest  say tthi, please (the host saw a drop the guest may not have)
//   ttagain  guest -> host  { ep }  a new match instead of `ep`
//   tthold   both ways      { q, on }  the sender cannot play now (no picture, or its player is away): the
//                                  match waits on both devices. Sent again until its `ttheld` { q } comes
//
// `ep` names a match (a time stamp: a reloaded host's is newer). Nothing moves on either device until the
// guest has said hello and the host has answered; after a drop in mid-rally the point is played again.

import { other } from './court.js';
import { applyRemote, createMatch, step } from './sim.js';
import { TUNING } from './tuning.js';

const AGE_MAX = 0.4; // s: a ball older than this on arrival (it was lost and sent again) ...
const AGE_LATE = 0.15; // ... starts from here instead, where it can still be played
const QUICK_MS = 4000; // the quickest message of the last one to two of these is the measure of the others
const INPUT_MS = 15; // paddle samples at most this often
const INPUT_IDLE_MS = 400; // and a resting one this often

/** How far the match has come: two for each strike, one more once its point is called. */
export const keyOf = (s) => 2 * s.n + (s.n > 0 && s.pn === s.n ? 1 : 0);
const keyEv = (ev) => 2 * ev.n + (ev.k === 'point' ? 1 : 0);
const num = (v) => typeof v === 'number' && Number.isFinite(v);

const BALL = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'wx', 'wy', 'wz'];
const isSide = (v) => v === 'host' || v === 'guest';
const isScore = (v) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && n >= 0);
/** A 'hit' or 'point' that `them` may send: whole, and theirs to decide. */
function goodEv(ev, them) {
  if (!ev || !Number.isInteger(ev.n) || ev.n < 1 || !isSide(ev.server) || !isScore(ev.score)) return false;
  if (ev.k === 'hit') return ev.side === them && num(ev.t) && !!ev.ball && BALL.every((k) => num(ev.ball[k]));
  return ev.k === 'point' && isSide(ev.to) && typeof ev.why === 'string';
}
function goodState(st) {
  return !!st && Number.isInteger(st.n) && isSide(st.server) && isScore(st.score) && !!st.ball && BALL.every((k) => num(st.ball[k])) && !!st.paddles && !!st.paddles.host && !!st.paddles.guest;
}

/**
 * @param {object} o
 * @param {'host'|'guest'} o.side this device's side
 * @param {number} o.target points to win (the host's; a guest takes the host's from its state)
 * @param {(msg: object) => any} o.send
 * @param {() => number|null} o.rtt the link's round trip, ms
 * @param {() => number} [o.stamp] a number that grows from one match to the next (Date.now)
 */
export function createLink({ side, target = 11, send, rtt, stamp = Date.now }) {
  const host = side === 'host';
  const them = other(side);
  const opts = { local: [side] };
  let s = createMatch({ target });
  let ep = host ? stamp() : 0;
  let present = false;
  let ready = false; // this device can show the game (its view is up)
  let waiting = true; // host: for the guest's hello; guest: for the answer
  let stopped = false; // the runner holds the game (the seam is being lined up)
  let away = false; // this device's player is not back yet
  let theyHold = false; // the other device cannot play now
  let holdSaid = true; // what this device last told of itself: true, it cannot play
  let holdQ = 0;
  let holdSent = 0;
  let holdDue = false; // that is not acknowledged yet
  let theirHoldQ = -1;
  let cold = false; // the match on here was over before this device ever saw it
  let dropped = false; // host: the other device was away
  let drop = host ? null : Math.random(); // guest: names its last absence (a new guest was away until now)
  let lastDrop = null; // host: the absence already dealt with
  let pend = null; // { key, ev, sent } my last word, until it is heard
  let stateSq = 0;
  let stateDue = 0; // host: the state that is not acknowledged yet (its sq), or 0
  let stateSent = 0;
  let re = 0; // host: the hello a state answers
  let hiQ = Math.floor(Math.random() * 1e9); // hellos are numbered from anywhere, so a new guest's are its own
  let hiFrom = hiQ + 1; // the first hello of this wait
  let hiSent = -1e9;
  let askSent = -1e9;
  let againEp = 0; // guest: the match it asked to end
  let againSent = 0;
  let theirs = null; // their newest paddle sample
  let theirQ = -1;
  let inQ = 0;
  let inSent = -1e9;
  let inLast = '';
  let nowMs = 0; // the last frame's time
  let debt = 0; // s the match is ahead of the clock
  let mine = null;
  const stats = { hits: 0, points: 0, resent: 0, late: 0, lets: 0, taken: 0, ageMs: 0 };

  const trip = () => {
    const v = rtt ? rtt() : null;
    const r = v == null ? NaN : Number(v);
    return Number.isFinite(r) && r >= 0 ? Math.min(r, 1500) : 20;
  };

  // How long a message really took. The round trip gives a quiet moment's half; a busy moment (Wi-Fi, or a
  // page that was slow to read) shows as a message later than the quickest of the last seconds, by the two
  // devices' own clocks (`w` in every ttev and input), whatever those clocks say.
  const quick = [{ lag: Infinity, trip: Infinity }, { lag: Infinity, trip: Infinity }]; // this stretch, the one before
  let quickAt = 0;
  const forgetQuick = () => quick.forEach((q) => (q.lag = q.trip = Infinity));
  function noteLag(w, now) {
    if (!num(w)) return 0;
    if (now - quickAt > QUICK_MS) {
      quickAt = now;
      Object.assign(quick[1], quick[0]);
      quick[0].lag = quick[0].trip = Infinity;
    }
    quick[0].lag = Math.min(quick[0].lag, now - w);
    quick[0].trip = Math.min(quick[0].trip, trip());
    return now - w - Math.min(quick[0].lag, quick[1].lag);
  }
  /** Seconds a message sent at `w` was on its way. */
  function onWay(w, now) {
    const late = noteLag(w, now);
    return (Math.min(quick[0].trip, quick[1].trip, trip()) / 2 + late) / 1000;
  }
  const isHeld = () => !present || !ready || away || theyHold || waiting || stopped;

  function tellHold(now) {
    holdSaid = !ready || away;
    holdQ = Math.max(holdQ + 1, stamp()); // grows from one page to the next too
    holdDue = true;
    sayHold(now);
  }
  function sayHold(now) {
    holdSent = now;
    send({ t: 'tthold', q: holdQ, on: holdSaid ? 1 : 0 });
  }
  /** `ready` or `away` may have changed: the other device is told at once. */
  function holdChanged(now) {
    if (present && holdSaid !== (!ready || away)) tellHold(now);
  }

  function post(ev, now) {
    pend = { key: keyEv(ev), ev, sent: now };
    if (ev.k === 'hit') stats.hits++;
    else stats.points++;
    tellPend(now);
  }
  const pendMsg = (now) => ({ ep, w: now, at: s.t + s.acc, ev: pend.ev });
  function tellPend(now) {
    pend.sent = now;
    send({ t: 'ttev', ...pendMsg(now) });
  }
  function tellState(now) {
    if (!host) return;
    stateSent = now;
    stateDue = ++stateSq;
    send({ t: 'state', ep, sq: stateSq, re, st: { ...s } });
  }
  function hello(now) {
    hiSent = now;
    hiQ++;
    tellHold(now); // the host may have missed a drop's worth of these
    send({ t: 'tthi', q: hiQ, d: drop, pend: pend ? pendMsg(now) : null });
  }

  /** Send on what this device decided. */
  function out(evs, now) {
    for (const ev of evs) {
      if (ev.k === 'hit' || ev.k === 'point') post(ev, now);
      else if (ev.k === 'serve' && host) tellState(now);
    }
    return evs;
  }
  const paddles = () => (theirs ? { [side]: mine, [them]: theirs } : { [side]: mine });

  /** What must be said again. */
  function pump(now) {
    if (!present) return;
    const slow = trip() * 1.5;
    if (pend && now - pend.sent > 60 + slow) {
      stats.resent++;
      tellPend(now);
    }
    if (holdDue && now - holdSent > 100 + slow) sayHold(now);
    if (host) {
      if (waiting && ready && now - askSent > 300 + slow) {
        askSent = now;
        send({ t: 'ttask' });
      }
      if (stateDue && !waiting && now - stateSent > 250 + slow) tellState(now);
    } else {
      if (waiting && ready && now - hiSent > 200 + slow) hello(now);
      if (againEp && now - againSent > 400 + slow) {
        againSent = now;
        send({ t: 'ttagain', ep: againEp });
      }
    }
  }

  function tellPaddle(now) {
    if (!present || !mine || now - inSent < INPUT_MS) return;
    const sig = `${mine.x.toFixed(4)},${mine.y.toFixed(4)},${mine.vx.toFixed(2)},${mine.vy.toFixed(2)}`;
    if (sig === inLast && now - inSent < INPUT_IDLE_MS) return;
    inLast = sig;
    inSent = now;
    send({ t: 'input', q: ++inQ, w: now, x: mine.x, y: mine.y, vx: mine.vx, vy: mine.vy });
  }

  /** Bring the match forward to this moment, `age` s after what was just taken over. */
  function catchUp(age, now) {
    const since = now - nowMs; // the next frame steps from the last one, not from here
    let a = age;
    if (a > AGE_MAX) {
      a = AGE_LATE;
      stats.late++;
    }
    a -= Math.min(Math.max(since, 0), 100) / 1000; // (a longer frame than that is cut short)
    debt = a < 0 ? -a : 0;
    return a > 0 ? out(step(s, a, paddles(), opts), now) : [];
  }

  function takeEvent(m, now) {
    const way = onWay(m.w, now);
    if (!goodEv(m.ev, them)) return [];
    const evs = applyRemote(s, m.ev);
    if (!evs.length) return [];
    if (pend && keyOf(s) > pend.key) pend = null; // their answer says they had it
    const age = Math.max(0, num(m.at) && num(m.ev.t) ? m.at - m.ev.t : 0) + way;
    stats.ageMs = age * 1000;
    if (!isHeld()) evs.push(...catchUp(age, now));
    return evs;
  }

  /** Host: the rally that a drop cut short does not count; the same player serves again. */
  function let_(now) {
    stats.lets++;
    pend = null;
    s.n += 1; // past anything either side said about the old rally
    s.pn = s.n;
    s.phase = 'point';
    s.point = null;
    s.need = null;
    s.since = TUNING.pointPause;
    return out(step(s, 1 / 240, null, opts), now);
  }

  function newMatch(now) {
    const pads = s.paddles;
    const first = other(s.first);
    s = createMatch({ target, first });
    s.paddles = pads;
    ep = Math.max(ep + 1, stamp());
    cold = false;
    pend = null;
    debt = 0;
    tellState(now);
    return [{ k: 'new' }, { k: 'serve', server: s.server }];
  }

  /** Guest: the host's whole match, if it knows more than this one. */
  function takeState(m, now) {
    if (!goodState(m.st) || !num(m.ep) || m.ep < ep) return [];
    send({ t: 'ttack', ep: m.ep, sq: m.sq });
    const fresh = m.ep > ep;
    if (waiting && m.re >= hiFrom && m.re <= hiQ) {
      waiting = false;
      theirQ = -1;
    }
    const st = m.st;
    const same = !fresh && keyOf(st) === keyOf(s) && st.score[0] === s.score[0] && st.score[1] === s.score[1] && st.server === s.server;
    if (!fresh && (same || keyOf(st) < keyOf(s))) return [];
    stats.taken++;
    const pads = { ...st.paddles, [side]: s.paddles[side] };
    const aim = { ...st.aim, [side]: s.aim[side] };
    s = { ...st, paddles: pads, aim, swing: null };
    ep = m.ep;
    if (fresh) cold = s.phase === 'over';
    pend = null;
    debt = 0;
    if (againEp && ep > againEp) againEp = 0;
    const evs = fresh ? [{ k: 'new' }] : [];
    if (s.phase === 'serve') evs.push({ k: 'serve', server: s.server });
    if (!isHeld()) evs.push(...catchUp(trip() / 2000, now));
    return evs;
  }

  return {
    side,
    stats,
    get state() {
      return s;
    },
    get ep() {
      return ep;
    },
    get held() {
      return isHeld();
    },
    /** Why nothing moves: 'peer' (the other device is not there), 'stop' (held here), or null. */
    get why() {
      return !present || waiting || theyHold ? 'peer' : stopped || away || !ready ? 'stop' : null;
    },
    /** The match on here was already over when it came (this page was loaded again): it was paid before. */
    get cold() {
      return cold;
    },
    get pending() {
      return pend;
    },
    get debt() {
      return debt;
    },

    /** This device has a picture to show: it may say hello, and play. Without one both devices wait. */
    setReady(on, now = nowMs) {
      if (ready === !!on) return;
      ready = !!on;
      holdChanged(now);
    },
    /** This device's player is away (the page is hidden, or not touched since): both devices wait. */
    setAway(on, now = nowMs) {
      if (away === !!on) return;
      away = !!on;
      holdChanged(now);
    },
    setStopped(on) {
      stopped = !!on;
    },
    setTarget(n) {
      target = n;
    },

    /** One frame: `dt` s of play and this player's newest paddle sample. Returns the sim's events. */
    frame(now, dt, sample) {
      nowMs = now;
      if (sample) mine = sample;
      pump(now);
      tellPaddle(now);
      if (isHeld()) return [];
      let d = dt - debt;
      debt = d < 0 ? -d : 0;
      if (d < 0) d = 0;
      return out(step(s, d, paddles(), opts), now);
    },

    /** A message of this game's; returns the sim's events it led to ({ k: 'new' }: another match began). */
    receive(m, now) {
      switch (m && m.t) {
        case 'ttev': {
          if (!num(m.ep) || !m.ev || m.ep > ep) return []; // of a match not here yet: it comes again
          send({ t: 'ttack', ep: m.ep, key: keyEv(m.ev) });
          return m.ep === ep ? takeEvent(m, now) : [];
        }
        case 'ttack':
          if (m.ep !== ep) return [];
          if (pend && m.key === pend.key) pend = null;
          if (stateDue && m.sq === stateDue) stateDue = 0;
          return [];
        case 'tthold':
          if (!num(m.q)) return [];
          send({ t: 'ttheld', q: m.q });
          if (m.q <= theirHoldQ) return [];
          theirHoldQ = m.q;
          theyHold = !!m.on;
          return [];
        case 'ttheld':
          if (m.q === holdQ) holdDue = false;
          return [];
        case 'input':
          if (![m.x, m.y, m.vx, m.vy, m.q].every(num) || m.q <= theirQ) return [];
          theirQ = m.q;
          noteLag(m.w, now);
          theirs = { x: m.x, y: m.y, vx: m.vx, vy: m.vy };
          return [];
        case 'state':
          return host ? [] : takeState(m, now);
        case 'ttask':
          if (!host && ready) hello(now);
          return [];
        case 'tthi': {
          if (!host) return [];
          const evs = [];
          const back = m.d != null && m.d !== lastDrop;
          if (m.pend && m.pend.ep === ep) evs.push(...takeEvent(m.pend, now));
          if ((dropped || back) && s.phase === 'rally') evs.push(...let_(now));
          if (dropped || back) theirQ = -1;
          if (back) lastDrop = m.d;
          dropped = false;
          waiting = false;
          re = m.q;
          tellHold(now);
          tellState(now);
          return evs;
        }
        case 'ttagain':
          return host && m.ep === ep ? newMatch(now) : [];
        default:
          return [];
      }
    },

    /** The other device came or went. */
    peer(on, now) {
      if (on === present) return;
      present = on;
      waiting = true;
      forgetQuick(); // it may be another page, with another clock
      hiFrom = hiQ + 1;
      if (!on) {
        dropped = true;
        if (!host) drop = Math.random();
        theirs = null;
        theyHold = false; // it says so again when it is back
        theirHoldQ = -1;
        return;
      }
      theirQ = -1;
      hiSent = askSent = -1e9;
      tellHold(now);
      pump(now);
    },

    /** Host: say where the match is (a guest asked). */
    tell(now) {
      if (host) tellState(now);
    },

    /** Another match: the host starts it, a guest asks until it comes. */
    again(now) {
      if (host) return newMatch(now);
      againEp = ep;
      againSent = now;
      send({ t: 'ttagain', ep });
      return [];
    },
  };
}
