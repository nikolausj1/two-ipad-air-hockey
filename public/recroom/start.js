// Rec Room start screens (CONTRACT.md section 44): Home and "Who's playing?" in the Two tone look,
// the words that name the device, and the small drawings on the tiles. lobby.js runs the screens;
// this module only fills in words and pictures and switches the lobby's look per screen.
// Every class it uses starts with `st-` (start.css), so nothing clashes with the other pages.
//
//   initStart()            fill the words and drawings into index.html (once, at start)
//   startMode(name)        the lobby's look for a screen name, or null while a game runs
//   W, say                 the device words, and the sentences lobby.js writes on the pairing screen

const Q = (() => {
  try {
    return new URLSearchParams(location.search);
  } catch {
    return new URLSearchParams('');
  }
})();

// ---------- the words for each kind of device ----------
// noun / nouns name the device in a sentence; one / two are the tile titles; self is this device;
// other is the device being looked for. A computer is only used for testing: it reads "screen".
const WORDS = {
  ipad: { kind: 'ipad', noun: 'iPad', nouns: 'iPads', one: 'One iPad', two: 'Two iPads', self: 'This iPad', other: 'the other iPad', tagline: 'A games room for two iPads' },
  iphone: { kind: 'iphone', noun: 'iPhone', nouns: 'iPhones', one: 'One iPhone', two: 'Two iPhones', self: 'This iPhone', other: 'the other iPhone', tagline: 'A games room for two iPhones' },
  phone: { kind: 'iphone', noun: 'phone', nouns: 'phones', one: 'One phone', two: 'Two phones', self: 'This phone', other: 'the other phone', tagline: 'A games room for two phones' },
  tablet: { kind: 'ipad', noun: 'tablet', nouns: 'tablets', one: 'One tablet', two: 'Two tablets', self: 'This tablet', other: 'the other tablet', tagline: 'A games room for two tablets' },
  computer: { kind: 'ipad', noun: 'screen', nouns: 'screens', one: 'This screen', two: 'Two iPads or iPhones', self: 'This screen', other: 'the other screen', tagline: 'A games room for two iPads' },
};

/** Which words to use: `?device=ipad|iphone|phone|tablet|computer` for testing, else what the browser says. */
export function detectDevice() {
  const forced = (Q.get('device') || '').toLowerCase();
  if (WORDS[forced]) return forced;
  // Inside the app (docs/rec-room/CONTRACT-ios.md) the shell says what the device is.
  const idiom = typeof window !== 'undefined' && window.RecRoomNative ? window.RecRoomNative.idiom : '';
  if (idiom === 'pad') return 'ipad';
  if (idiom === 'phone') return 'iphone';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'phone' : 'tablet';
  return 'computer';
}

export const DEVICE = detectDevice();
export const W = WORDS[DEVICE];

// A capital first letter, except on names such as iPad and iPhone.
const cap = (s) => (/^[a-z][A-Z]/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1));

/**
 * True inside the iOS app, where the two devices link directly with no internet and no website
 * to scan (docs/rec-room/CONTRACT-ios.md). Asked each time, not once: a test page installs a
 * stand-in for the app after this file has loaded.
 */
export function inApp() {
  try {
    return !!(window.RecRoomNative && window.RecRoomNative.link);
  } catch {
    return false;
  }
}

/** Words written into the markup: elements with `data-w="key"` get the text, `data-w-label="key"` the aria-label. */
const text = () => ({
  tagline: W.tagline,
  two: W.two,
  one: W.one,
  self: W.self,
  nearby: `${cap(W.nouns)} nearby`,
  scan: `Scan this with ${W.other}'s camera\u2026`,
  local: `This page is open as localhost, so the link only works on this device. Open it by the computer's network address for ${W.other}.`,
  // In the app there is nothing to scan, so the code is the only other way.
  typeCode: inApp() ? `Type the code shown on ${W.other}.` : `\u2026or type the code shown on ${W.other}.`,
  codeLabel: `${cap(W.other)}'s code`,
});

/** The sentences lobby.js writes on the pairing screen. */
export const say = {
  idle: 'Nobody found yet.',
  get idleHint() {
    return inApp()
      ? `Is Rec Room open on ${W.other}, with ${W.two} tapped? Both need Wi-Fi turned on. No internet is needed.`
      : `Is Rec Room open on ${W.other}, on the same Wi-Fi, with ${W.two} tapped?`;
  },
  many: `More than one ${W.noun} found.`,
  manyHint: `Tap the code shown on ${W.other}.`,
  looking: `Looking for ${W.other}\u2026`,
  lookingHint: `Open Rec Room on it and tap ${W.two}. Lay them flat, top edge to top edge.`,
  checkCode: ` Check the code on ${W.other}.`,
  full: `That table already has two ${W.nouns}.`,
  typeCode: `Type the 4-letter code shown on ${W.other}.`,
  // In the app only: the link is direct, so the advice is about the devices, not the internet.
  cannotOpen: 'Could not open a table.',
  cannotOpenHint: 'Check that Wi-Fi is turned on, then try again.',
  cannotReach: (code) => `Could not connect to ${code}. Bring the two ${W.nouns} close together and try again.`,
  version: `The two ${W.nouns} have different versions of Rec Room. Update both from the App Store.`,
  denied: `Rec Room needs Local Network access to find ${W.other}.`,
  deniedHint: 'Turn on Local Network for Rec Room in Settings, then come back.',
};

// ---------- drawings (millimetres, roughly true size) ----------
const DEV = {
  ipad: { w: 178, h: 247, bz: 10, rx: 20, mark: 'dot' },
  // a shorter phone for the tile drawings, so a pair end to end is not a thin sliver
  iphone: { w: 72, h: 120, bz: 4, rx: 11, mark: 'pill' },
};
const ROT = { top: 0, right: 90, bottom: 180, left: -90 };
const f = (n) => Math.round(n * 100) / 100;

/** One device, drawn upright with its top edge up, then turned so its top edge faces `side`. */
function deviceSVG(kind, cx, cy, side) {
  const d = DEV[kind];
  const x = -d.w / 2;
  const y = -d.h / 2;
  const sy = y + d.bz;
  const sh = d.h - 2 * d.bz;
  const mark =
    d.mark === 'dot'
      ? `<circle class="st-cam" cx="0" cy="${f(y + d.bz / 2)}" r="${f(d.bz * 0.24)}"/>`
      : `<rect class="st-notch" x="${f(-d.w * 0.15)}" y="${f(sy + 3)}" width="${f(d.w * 0.3)}" height="${f(d.w * 0.085)}" rx="${f(d.w * 0.0425)}"/>`;
  // the long table line: the logo's three stripes, running the length of the screen;
  // a device turned the other way lists them in reverse, so red stays on one side across the seam
  const lw = d.w * 0.026;
  const gap = d.w * 0.052;
  const order = side === 'left' || side === 'bottom' ? ['g', 'o', 'r'] : ['r', 'o', 'g'];
  const line = `<g class="st-tline">${order.map((c, i) => `<rect class="st-tl-${c}" x="${f((i - 1) * gap - lw / 2)}" y="${f(sy)}" width="${f(lw)}" height="${f(sh)}"/>`).join('')}</g>`;
  return `<g class="st-dev" transform="translate(${f(cx)} ${f(cy)}) rotate(${ROT[side]})">
    <rect class="st-bez" x="${x}" y="${y}" width="${d.w}" height="${d.h}" rx="${d.rx}"/>
    <rect class="st-scr" x="${x + d.bz}" y="${sy}" width="${d.w - 2 * d.bz}" height="${sh}" rx="${f(Math.max(2, d.rx - d.bz))}"/>
    ${line}${mark}
  </g>`;
}

/** The disc that crosses the seam: a cream disc with a red ring. */
function disc(size) {
  return `<use href="#st-disc" x="${f(-size / 2)}" y="${f(-size / 2)}" width="${f(size)}" height="${f(size)}"/>`;
}
const discSize = (d) => d.w * (d.w < 100 ? 0.56 : 0.32) * 1.15;

/**
 * Two iPads: two devices end to end on their sides. The disc is slid from one screen across the seam
 * to the other, rests, and is slid back (start.css, st-run); with reduced motion it rests on the seam.
 */
function iconTwo(kind) {
  const d = DEV[kind];
  const m = d.w * 0.07;
  const gap = d.h * 0.02;
  const Wd = 2 * d.h + gap + 2 * m;
  const Hd = d.w + 2 * m;
  const seamX = Wd / 2;
  const cy = Hd / 2;
  const size = discSize(d);
  // how far the disc runs each way from the seam: it stops short of the far end of each screen
  const run = d.h + gap / 2 - d.bz - size * 0.75;
  return `<svg class="st-ico" viewBox="0 0 ${f(Wd)} ${f(Hd)}" aria-hidden="true">
    ${deviceSVG(kind, seamX - gap / 2 - d.h / 2, cy, 'right')}${deviceSVG(kind, seamX + gap / 2 + d.h / 2, cy, 'left')}
    <g transform="translate(${f(seamX)} ${f(cy)})"><g class="st-run" style="--st-run:${f(run)}px">${disc(size)}</g></g></svg>`;
}

/** One iPad: one device upright with the disc on it, at the same height as the pair. */
function iconOne(kind) {
  const d = DEV[kind];
  const m = d.w * 0.07;
  const Hd = d.w + 2 * m;
  const sc = (Hd - 2 * m) / d.h;
  const Wd = d.w * sc + 2 * m;
  return `<svg class="st-ico" viewBox="0 0 ${f(Wd)} ${f(Hd)}" aria-hidden="true">
    <g transform="translate(${f(Wd / 2)} ${f(Hd / 2)}) scale(${f(sc)})">${deviceSVG(kind, 0, 0, 'top')}</g>
    <g transform="translate(${f(Wd / 2)} ${f(Hd / 2 + d.h * sc * 0.2)})">${disc(discSize(d) * sc)}</g></svg>`;
}

/**
 * Who's playing: one device on its side with the disc on it, and a player at its left end
 * (`people` 1) or at each end (2). Same height as the Home drawings; room is kept at both ends
 * in both drawings, so the device is the same size and in the same place on both tiles.
 */
function iconPlayers(kind, people) {
  const d = DEV[kind];
  const m = d.w * 0.07;
  const Hd = d.w + 2 * m;
  const ph = Hd * 0.5; // the player mark's height
  const pw = ph * (32 / 31.5);
  const g = d.w * 0.1;
  const Wd = 2 * m + 2 * (pw + g) + d.h;
  const cy = Hd / 2;
  const cx = Wd / 2;
  const s = ph / 31.5;
  // head and shoulders, drawn in a box 32 wide, from y -13.5 to 18
  const who = (x) => `<g class="st-person" transform="translate(${f(x)} ${f(cy - 2.25 * s)}) scale(${f(s)})">
      <circle cx="0" cy="-6" r="7.5"/><path d="M -16 18 C -16 4 -8 1 0 1 C 8 1 16 4 16 18 Z"/></g>`;
  let ppl = who(m + pw / 2);
  if (people === 2) ppl += who(Wd - m - pw / 2);
  return `<svg class="st-ico" viewBox="0 0 ${f(Wd)} ${f(Hd)}" aria-hidden="true">
    ${deviceSVG(kind, cx, cy, 'right')}
    <g transform="translate(${f(cx)} ${f(cy)})">${disc(discSize(d))}</g>${ppl}</svg>`;
}

const DEFS = `<svg class="st-defs" width="0" height="0" aria-hidden="true" focusable="false">
<symbol id="st-disc" viewBox="0 0 40 40">
  <circle class="st-disc" cx="20" cy="20" r="18"/>
  <circle class="st-disc-ring" cx="20" cy="20" r="10.5" fill="none" stroke-width="3.6"/>
</symbol></svg>`;

/** Fill the words and drawings into the lobby's markup. Safe to call more than once. */
export function initStart() {
  const TEXT = text();
  for (const el of document.querySelectorAll('[data-w]')) {
    const t = TEXT[el.dataset.w];
    if (typeof t === 'string') el.textContent = t;
  }
  for (const el of document.querySelectorAll('[data-w-label]')) {
    const t = TEXT[el.dataset.wLabel];
    if (typeof t === 'string') el.setAttribute('aria-label', t);
  }
  const kind = W.kind;
  const icons = { two: () => iconTwo(kind), one: () => iconOne(kind), solo: () => iconPlayers(kind, 1), duo: () => iconPlayers(kind, 2) };
  for (const el of document.querySelectorAll('[data-st-icon]')) {
    const make = icons[el.dataset.stIcon];
    if (make) el.innerHTML = make();
  }
  const lobby = document.getElementById('lobby');
  if (lobby && !document.getElementById('st-disc')) lobby.insertAdjacentHTML('afterbegin', DEFS);
}

const GREEN = '#0b2a20';
const WALNUT = '#2b1810';

/**
 * The lobby's look for a screen: Home and "Who's playing?" fill the screen in the Two tone look,
 * the pairing screen sits on flat bottle green under the small lockup, the set-up screen has its
 * green band over cream (setup.css, #lobby.st-setup), the rest keep the walnut and the brass sign.
 * `name` null: a game is up (walnut in the browser's bar).
 */
export function startMode(name) {
  const lobby = document.getElementById('lobby');
  const start = name === 'home' || name === 'who';
  const pair = name === 'pair';
  const setup = name === 'setup';
  if (lobby) {
    lobby.classList.toggle('st-start', start);
    lobby.classList.toggle('st-pair', pair);
    lobby.classList.toggle('st-setup', setup);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', start || pair || setup ? GREEN : WALNUT);
}
