// Darts: finish hints. The shortest way out for what is left, found by searching real darts and
// ranking them the way a player is told them, not read from a typed table. Pure. See docs/rec-room/CONTRACT-darts.md section 3.

/** Doubles (by number) a player is told to finish on, best first; every even one, then the odd ones. */
const DOUBLE_PREF = [20, 16, 18, 12, 8, 10, 14, 4, 2, 6, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1];
/** The ones worth setting up for: miss into the single and another double is left. */
const GOOD_DOUBLES = [20, 16, 18, 12, 8, 10];

// `hard`: how narrow a bed is to set up with: 0 the fat single, 1 a treble, 1.5 a double or the
// 25 ring, 2 the bull. `cls`: how good a dart is to finish on (0 best), filled in below.
const dart = (label, value, hard) => ({ label, value, hard });

/** Every dart that scores: what the darts before the last one are chosen from. */
const ORDER = (() => {
  const list = [];
  for (let n = 20; n >= 1; n--) list.push(dart(`T${n}`, 3 * n, 1));
  for (let n = 20; n >= 1; n--) list.push(dart(String(n), n, 0));
  for (const n of DOUBLE_PREF) list.push(dart(`D${n}`, 2 * n, 1.5));
  list.push(dart('25', 25, 1.5), dart('BULL', 50, 2));
  return list;
})();

/**
 * The darts that may end a finish, best first, each with its class and its rank in the list.
 * Double out: the six good doubles, the other even ones, the odd ones, the bull last (nobody is
 * told to go for the bull while a double will do). Straight out: a single before anything narrow.
 */
function lastTable(out) {
  let pool;
  if (out === 'straight') {
    const cls = (d) => (d.hard ? 1 : 0);
    pool = ORDER.map((d) => ({ ...d, cls: cls(d) })).sort((a, b) => a.cls - b.cls);
  } else {
    const cls = (n) => (GOOD_DOUBLES.includes(n) ? 0 : n % 2 === 0 ? 1 : 2);
    pool = DOUBLE_PREF.map((n) => ({ ...dart(`D${n}`, 2 * n, 1.5), cls: cls(n) }));
    pool.push({ ...dart('BULL', 50, 2), cls: 3 });
  }
  const t = new Map();
  pool.forEach((d, rank) => {
    if (!t.has(d.value)) t.set(d.value, { ...d, rank });
  });
  return t;
}
const LAST = { double: lastTable('double'), straight: lastTable('straight') };

/**
 * How a finish ranks among those of the same length, lowest first: the best dart to end on, then
 * the easiest beds on the way (a single sets up a double better than a treble does), then
 * the biggest first dart (T20 where it works), the biggest second, and the last dart's own rank.
 */
function better(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/** The best finish of exactly `n` darts for `rem`, or null. */
function find(rem, n, out) {
  const last = LAST[out];
  if (n === 1) {
    const c = last.get(rem);
    return c ? [c] : null;
  }
  let best = null;
  let bestKey = null;
  const consider = (ds) => {
    const end = ds[ds.length - 1];
    let hard = 0;
    for (let i = 0; i < ds.length - 1; i++) hard += ds[i].hard;
    const key = [end.cls, hard, -ds[0].value, ds.length === 3 ? -ds[1].value : 0, end.rank];
    if (!best || better(key, bestKey)) {
      best = ds;
      bestKey = key;
    }
  };
  for (const a of ORDER) {
    if (a.value >= rem) continue;
    if (n === 2) {
      const c = last.get(rem - a.value);
      if (c) consider([a, c]);
      continue;
    }
    for (const b of ORDER) {
      if (a.value + b.value >= rem) continue;
      const c = last.get(rem - a.value - b.value);
      if (c) consider([a, b, c]);
    }
  }
  return best;
}

const memo = new Map();

/**
 * The labels of a finish for `left` with at most `darts` darts, the shortest there is, or null.
 * @param {number} left what is left
 * @param {number} darts darts in hand, 1..3
 * @param {'double'|'straight'} out
 * @returns {string[]|null} e.g. ['T20', 'T18', 'D8']
 */
export function checkout(left, darts, out) {
  const l = Math.floor(Number(left));
  if (!(l >= 1)) return null;
  const k = darts === undefined || !(Number(darts) >= 1) ? 3 : Math.min(3, Math.floor(Number(darts)));
  const mode = out === 'straight' ? 'straight' : 'double';
  if (l > (mode === 'straight' ? 180 : 170)) return null;
  const key = `${mode}:${k}:${l}`;
  if (memo.has(key)) {
    const m = memo.get(key);
    return m && m.slice();
  }
  let best = null;
  for (let n = 1; n <= k && !best; n++) best = find(l, n, mode);
  const labels = best ? best.map((d) => d.label) : null;
  memo.set(key, labels);
  return labels && labels.slice();
}
