// Bowling rules: ten-pin scoring for one or two players over 5 or 10 frames. Pure.
// See docs/rec-room/CONTRACT-bowling.md section 5.
//
// The match keeps only what was thrown: per seat, a flat list of pins knocked
// and a parallel list of foul flags. Every number a caller can ask for (marks,
// running totals, whose turn, which ball, whether the rack is full) is worked
// out again from those lists after each delivery. That keeps getState tiny and
// makes it impossible for two iPads to disagree about derived values.

export const FRAME_CHOICES = [5, 10];
export const DEFAULT_FRAMES = 10;

const PINS = 10;
const COLORS = 6; // BALL_COLORS in tuning.js

const cleanFrames = (n) => (n === 5 ? 5 : DEFAULT_FRAMES);

/**
 * Walk one seat's deliveries frame by frame.
 *
 * A "rack" is a set of ten pins. The first ball at a rack can be a strike; a
 * later ball at the same rack that clears it is a spare. The first ball of a
 * frame is always at a fresh rack. In the last frame a strike or a spare earns
 * a new rack. A foul counts no pins and respots whatever it knocked: on a first
 * ball that means all ten again, and ten on the next ball is a spare (it is the
 * frame's second ball). A foul on the extra balls after a clear still leaves a
 * full rack, and the ball after it is a first ball at that rack again.
 *
 * @param {number[]} pins flat list of pins knocked, one per delivery
 * @param {number[]} fouls parallel list, 1 for a foul
 * @param {number} frames
 */
function analyze(pins, fouls, frames) {
  const out = {
    sheet: [],
    total: 0,
    completed: 0, // frames finished
    mid: false, // a frame has been started and is not finished
    ballNo: 1, // which ball of the frame in progress comes next
    stand: PINS, // pins standing for the next ball of the frame in progress
    streak: 0, // strikes in a row ending at the latest ball
    last: null, // the latest ball: { frame, ball, pins, foul, mark, before, cleared, done }
  };
  let i = 0;
  let known = true; // every frame so far has its final number
  let running = 0;
  let streak = 0;

  for (let fi = 0; fi < frames; fi++) {
    const isLast = fi === frames - 1;
    const start = i;
    const balls = [];
    let stand = PINS;
    let prevCleared = false;
    let prevFoul = false;
    let done = false;

    while (!done && i < pins.length) {
      const k = balls.length;
      const first = k === 0 || prevCleared || (prevFoul && k > 1);
      const before = stand;
      const foul = fouls[i] === 1;
      const n = foul ? 0 : Math.max(0, Math.min(pins[i], before));
      let mark;
      if (foul) mark = 'F';
      else if (first) mark = n === PINS ? 'X' : n === 0 ? '-' : String(n);
      else mark = n === before ? '/' : n === 0 ? '-' : String(n);
      let cleared = false;
      if (!foul) {
        stand -= n;
        if (stand === 0) {
          cleared = true;
          stand = PINS; // a new rack, if the frame goes on
        }
      }
      streak = mark === 'X' ? streak + 1 : 0;
      balls.push({ pins: n, foul, mark, before, cleared });
      prevCleared = cleared;
      prevFoul = foul;
      i++;

      const sum01 = balls[0].pins + (balls.length > 1 ? balls[1].pins : 0);
      if (isLast) {
        const extra = balls[0].pins === PINS || (balls.length > 1 && sum01 === PINS);
        done = balls.length >= 3 || (balls.length === 2 && !extra);
      } else {
        done = balls[0].pins === PINS || balls.length >= 2;
      }
      out.last = { frame: fi + 1, ball: balls.length, pins: n, foul, mark, before, cleared, done };
    }

    if (balls.length === 0) {
      out.sheet.push({ marks: [], cum: null });
      known = false;
      continue;
    }

    // Frame total: its own pins, plus the bonus balls that have been thrown.
    let base = 0;
    for (const b of balls) base += b.pins;
    let bonus = 0;
    let bonusKnown = true;
    if (!isLast && done) {
      if (balls[0].pins === PINS) {
        // strike: the next two deliveries, wherever they fall
        const a = start + 1;
        if (a < pins.length) bonus += pins[a];
        if (a + 1 < pins.length) bonus += pins[a + 1];
        bonusKnown = a + 1 < pins.length;
      } else if (balls.length === 2 && base === PINS) {
        // spare: the next delivery
        const a = start + 2;
        if (a < pins.length) bonus += pins[a];
        bonusKnown = a < pins.length;
      }
    } else if (!isLast && !done) {
      bonusKnown = false;
    } else if (isLast) {
      bonusKnown = done;
    }
    running += base + bonus;
    if (!(done && bonusKnown)) known = false;
    out.sheet.push({ marks: balls.map((b) => b.mark), cum: known ? running : null });

    if (done) out.completed++;
    else {
      out.mid = true;
      out.ballNo = balls.length + 1;
      out.stand = stand;
    }
  }
  out.total = running;
  out.streak = out.last && out.last.mark === 'X' ? streak : 0;
  return out;
}

/**
 * @param {{players?: number, frames?: number, firstSeat?: number}} [opts]
 */
export function createMatch({ players = 2, frames = DEFAULT_FRAMES, firstSeat = 0 } = {}) {
  let lists = [
    { p: [], f: [] },
    { p: [], f: [] },
  ];
  let ana = [null, null];

  const match = {
    players: players === 1 ? 1 : 2,
    frames: cleanFrames(frames),
    first: firstSeat === 1 && players !== 1 ? 1 : 0,
    turn: 0,
    frame: 1,
    ball: 1,
    count: 0,
    fresh: true,
    over: false,
    winner: null,
    tie: false,
    scores: [0, 0],
    colors: [0, 1],
    max: 0,

    /** Set a seat's ball colour (0..5). */
    setColor(seat, i) {
      if (seat !== 0 && seat !== 1) return;
      const c = Math.floor(i);
      if (Number.isFinite(c)) match.colors[seat] = Math.max(0, Math.min(COLORS - 1, c));
    },

    /**
     * One delivery by the seat on turn. `pins` is how many fell, clamped to
     * what stood; a foul counts none. Null once the match is over.
     * @returns {{seat:number, frame:number, ball:number, pins:number, foul:boolean, mark:string,
     *   streak:number, frameDone:boolean, rerack:boolean, next:(number|null), over:boolean}|null}
     */
    roll(pins, foul = false) {
      if (match.over) return null;
      const seat = match.turn;
      const stand = ana[seat].mid ? ana[seat].stand : PINS;
      const fl = !!foul;
      const n = fl ? 0 : Math.max(0, Math.min(Math.floor(Number(pins)) || 0, stand));
      lists[seat].p.push(n);
      lists[seat].f.push(fl ? 1 : 0);
      match.count++;
      refresh();
      const a = ana[seat];
      const lb = a.last;
      let mark;
      if (lb.foul) mark = 'foul';
      else if (lb.mark === 'X') mark = 'strike';
      else if (lb.mark === '/') mark = 'spare';
      else if (lb.pins === 0) mark = 'miss';
      else mark = 'open';
      return {
        seat,
        frame: lb.frame,
        ball: lb.ball,
        pins: lb.pins,
        foul: lb.foul,
        mark,
        streak: a.streak,
        frameDone: lb.done,
        // A new rack is needed when the frame is over, when a strike or spare
        // leaves a ball still to come, and when a foul on a full rack respots it.
        rerack: lb.done || lb.cleared || (lb.foul && lb.before === PINS),
        next: match.over ? null : match.turn,
        over: match.over,
      };
    },

    /** One entry per frame: the marks thrown so far and the running total once its bonus is known. */
    sheet(seat) {
      const a = ana[seat === 1 ? 1 : 0];
      return a.sheet.map((c) => ({ marks: c.marks.slice(), cum: c.cum }));
    },

    /** A new match. Keeps the ball colours. */
    reset({ firstSeat: seat = 0, frames: f } = {}) {
      match.first = seat === 1 && match.players === 2 ? 1 : 0;
      if (f !== undefined) match.frames = cleanFrames(f);
      lists = [
        { p: [], f: [] },
        { p: [], f: [] },
      ];
      match.count = 0;
      refresh();
    },

    getState() {
      return {
        players: match.players,
        frames: match.frames,
        first: match.first,
        count: match.count,
        colors: [match.colors[0], match.colors[1]],
        p: [lists[0].p.slice(), lists[1].p.slice()],
        f: [lists[0].f.slice(), lists[1].f.slice()],
      };
    },

    setState(s) {
      match.players = s.players === 1 ? 1 : 2;
      match.frames = cleanFrames(s.frames);
      match.first = s.first === 1 && match.players === 2 ? 1 : 0;
      match.count = Number.isFinite(s.count) ? s.count : 0;
      match.colors = [0, 1];
      if (Array.isArray(s.colors)) {
        match.setColor(0, s.colors[0]);
        match.setColor(1, s.colors[1]);
      }
      const get = (arr, k) => (Array.isArray(arr) && Array.isArray(arr[k]) ? arr[k].slice() : []);
      lists = [
        { p: get(s.p, 0), f: get(s.f, 0) },
        { p: get(s.p, 1), f: get(s.f, 1) },
      ];
      refresh();
    },
  };

  /** Work every derived field out again from the lists. */
  function refresh() {
    const fr = match.frames;
    ana = [analyze(lists[0].p, lists[0].f, fr), analyze(lists[1].p, lists[1].f, fr)];
    const two = match.players === 2;
    const f = match.first;
    const s = 1 - f;
    let turn = 0;
    if (two) {
      if (ana[f].mid) turn = f;
      else if (ana[s].mid) turn = s;
      else turn = ana[f].completed > ana[s].completed ? s : f;
    }
    match.over = ana[0].completed >= fr && (!two || ana[1].completed >= fr);
    match.turn = turn;
    const a = ana[turn];
    match.frame = Math.min(fr, a.completed + 1);
    match.ball = match.over ? 1 : a.mid ? a.ballNo : 1;
    match.fresh = match.over || !a.mid || a.stand === PINS;
    match.scores = [ana[0].total, two ? ana[1].total : 0];
    match.max = fr * 30;
    match.winner = null;
    match.tie = false;
    if (match.over && two) {
      if (match.scores[0] === match.scores[1]) match.tie = true;
      else match.winner = match.scores[0] > match.scores[1] ? 0 : 1;
    }
  }

  refresh();
  return match;
}
