// Ticket payouts: how many tickets a finished game pays, and why. Pure: no DOM,
// no storage. See docs/rec-room/CONTRACT.md section 32.2.

export const RATES = {
  alley: {
    ticketPoints: 30, // 1 ticket per this many points
    perHundred: 2, // per 100 pocket
    lastBallHundred: 10, // the last ball scored 100
    win: 3,
  },
  shuffleboard: {
    perPoint: 1,
    perHanger: 2,
    shutout: 10, // you won and they scored 0
    win: 3,
  },
  bowling: {
    pinsPer: 10, // 1 ticket per this many pins (floor)
    perStrike: 1,
    perTurkey: 5, // each run of three strikes in a row
    cleanGame: 5, // every frame a strike or a spare
    win: 3,
  },
  darts: {
    perVisit: 1,
    perOuterBull: 1, // 25
    perBull: 2, // 50
    perTon: 3, // a visit of 100 to 179, not bust
    perMax: 20, // a 180
    checkout: 5, // the winning visit in 01
    bigCheckout: 10, // more, if the checkout was this big or more
    bigCheckoutFrom: 100,
    win: 3,
  },
  cornhole: {
    perPoint: 1,
    perHole: 2, // each bag in the hole, whatever it scored in the round
    perAirmail: 3, // a bag that went in without touching the board first, on top of the hole
    perFourBagger: 10, // all four of a round's bags in the hole
    win: 3,
  },
  hoops: {
    pointsPer: 6, // 1 ticket per this many points (floor)
    basketsPer: 5, // 1 ticket per this many baskets (floor)
    hotStreak: 3, // a best streak of 5 or more
    hotStreakFrom: 5,
    bigStreak: 6, // a best streak of 10 or more
    bigStreakFrom: 10,
    win: 3,
  },
  airhockey: {
    perGoal: 2,
    shutout: 5, // you won and they scored 0
    win: 3,
  },
  tabletennis: {
    perPoint: 1, // these games score more often than air hockey, so a point pays one and not two
    shutout: 5, // you won and they scored 0
    win: 3,
  },
  foosball: {
    perGoal: 1, // a match is many short goals, so a goal pays one
    shutout: 5, // you won and they scored 0
    win: 3,
  },
};

export const MIN_TICKETS = 2;

const WORDS = ['no', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** A whole number >= 0; anything else is 0. */
function num(x) {
  const n = Number(x);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
/** Count as words up to nine ("a", "two"...), digits above. */
const count = (n) => (n < WORDS.length ? WORDS[n] : String(n));
/** "a hanger" / "two hangers" */
// "an" before a vowel sound: "an outer bull", "an 80 checkout", "an 11 checkout", "an 18 checkout".
const anSound = (word) => /^([aeiou]|8|11(\D|$)|18(\D|$))/i.test(String(word));
const article = (word) => (anSound(word) ? 'an' : 'a');
const things = (n, one, many) => (n === 1 && count(n) === 'a' ? `${article(one)} ${one}` : `${count(n)} ${n === 1 ? one : many}`);

function lineList() {
  const lines = [];
  return {
    lines,
    add(n, reason) {
      if (n > 0) lines.push({ text: `${n} for ${reason}`, n });
    },
  };
}

const R = RATES;

function alley(f) {
  const r = R.alley;
  const { lines, add } = lineList();
  const score = num(f.score);
  const tp = num(f.ticketPoints) || r.ticketPoints;
  add(Math.floor(score / tp), `${score} points`);
  const h = num(f.hundreds);
  add(h * r.perHundred, h === 1 ? 'a 100' : `${count(h)} 100s`);
  if (num(f.lastBall) >= 100 || f.lastBall === true) add(r.lastBallHundred, 'a 100 on the last ball');
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

function shuffleboard(f) {
  const r = R.shuffleboard;
  const { lines, add } = lineList();
  const p = num(f.points);
  add(p * r.perPoint, `${p} ${p === 1 ? 'point' : 'points'}`);
  const h = num(f.hangers);
  add(h * r.perHanger, things(h, 'hanger', 'hangers'));
  if (f.won === true && f.shutout === true) add(r.shutout, 'a shutout');
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

/** Strikes, turkeys and whether the game was clean, from the sheet's marks. */
export function bowlingStats(marks) {
  const frames = Array.isArray(marks) ? marks.map((m) => (Array.isArray(m) ? m : [])) : [];
  let strikes = 0;
  let run = 0;
  let turkeys = 0;
  for (const fm of frames) {
    for (const m of fm) {
      if (m === 'X') {
        strikes++;
        run++;
      } else {
        turkeys += Math.floor(run / 3);
        run = 0;
      }
    }
  }
  turkeys += Math.floor(run / 3);
  const clean = frames.length > 0 && frames.every((fm) => fm[0] === 'X' || fm[1] === '/');
  return { strikes, turkeys, clean };
}

function bowling(f) {
  const r = R.bowling;
  const { lines, add } = lineList();
  const score = num(f.score);
  const { strikes, turkeys, clean } = bowlingStats(f.marks);
  add(Math.floor(score / r.pinsPer), `${score} pins`);
  add(strikes * r.perStrike, things(strikes, 'strike', 'strikes'));
  add(turkeys * r.perTurkey, things(turkeys, 'turkey', 'turkeys'));
  if (clean) add(r.cleanGame, 'a clean game');
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

function darts(f) {
  const r = R.darts;
  const { lines, add } = lineList();
  const v = num(f.visits);
  add(v * r.perVisit, `${v} ${v === 1 ? 'visit' : 'visits'}`);
  const b = num(f.bulls);
  add(b * r.perOuterBull, things(b, 'outer bull', 'outer bulls'));
  const d = num(f.doubleBulls);
  add(d * r.perBull, things(d, 'bull', 'bulls'));
  const t = num(f.tons);
  add(t * r.perTon, things(t, 'ton', 'tons'));
  const m = num(f.maxes);
  add(m * r.perMax, m === 1 ? 'a 180' : `${count(m)} 180s`);
  const c = num(f.checkout);
  if (c > 0) {
    add(r.checkout, `${article(c)} ${c} checkout`);
    if (c >= r.bigCheckoutFrom) add(r.bigCheckout, 'a big checkout');
  }
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

function cornhole(f) {
  const r = R.cornhole;
  const { lines, add } = lineList();
  const p = num(f.points);
  add(p * r.perPoint, `${p} ${p === 1 ? 'point' : 'points'}`);
  const h = num(f.holes);
  add(h * r.perHole, things(h, 'cornhole', 'cornholes'));
  const a = num(f.airmails);
  add(a * r.perAirmail, things(a, 'airmail', 'airmails'));
  const b = num(f.fourBaggers);
  add(b * r.perFourBagger, things(b, 'four-bagger', 'four-baggers'));
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

function hoops(f) {
  const r = R.hoops;
  const { lines, add } = lineList();
  const score = num(f.score);
  add(Math.floor(score / r.pointsPer), `${score} ${score === 1 ? 'point' : 'points'}`);
  const b = num(f.baskets);
  add(Math.floor(b / r.basketsPer), `${b} ${b === 1 ? 'basket' : 'baskets'}`);
  const s = num(f.bestStreak);
  if (s >= r.bigStreakFrom) add(r.bigStreak, 'a hot streak');
  else if (s >= r.hotStreakFrom) add(r.hotStreak, 'a hot streak');
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

function airhockey(f) {
  const r = R.airhockey;
  const { lines, add } = lineList();
  const g = num(f.goals);
  add(g * r.perGoal, things(g, 'goal', 'goals'));
  if (f.won === true && num(f.against) === 0) add(r.shutout, 'a shutout');
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

function tabletennis(f) {
  const r = R.tabletennis;
  const { lines, add } = lineList();
  const p = num(f.points);
  add(p * r.perPoint, `${p} ${p === 1 ? 'point' : 'points'}`);
  if (f.won === true && num(f.against) === 0) add(r.shutout, 'a shutout');
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

function foosball(f) {
  const r = R.foosball;
  const { lines, add } = lineList();
  const g = num(f.goals);
  add(g * r.perGoal, things(g, 'goal', 'goals'));
  if (f.won === true && num(f.against) === 0) add(r.shutout, 'a shutout');
  if (f.won === true) add(r.win, 'the win');
  return lines;
}

const GAMES = { alley, shuffleboard, bowling, darts, cornhole, hoops, airhockey, tabletennis, foosball };

/**
 * @param {'alley'|'shuffleboard'|'bowling'|'darts'|'cornhole'|'hoops'|'airhockey'|'tabletennis'|'foosball'} game
 * @param {object} facts
 * @returns {{ total: number, lines: {text: string, n: number}[] }}
 */
export function payout(game, facts) {
  const f = facts && typeof facts === 'object' ? facts : {};
  const fn = Object.prototype.hasOwnProperty.call(GAMES, game) ? GAMES[game] : null;
  let lines = [];
  try {
    lines = fn ? fn(f) : [];
  } catch {
    lines = [];
  }
  let total = lines.reduce((s, l) => s + l.n, 0);
  if (total < MIN_TICKETS) {
    const top = MIN_TICKETS - total;
    lines.push({ text: `${top} for playing`, n: top });
    total = MIN_TICKETS;
  }
  return { total, lines };
}
