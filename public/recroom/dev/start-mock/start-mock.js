// Rec Room start screen mock. A stand-alone review page: not wired to the lobby.
// Query options: screen=home|who|pair, device=ipad|iphone|phone|tablet|computer,
// state=looking|found|linked, backup=1, note=mixed, tip=home, t=<seconds>, opt=a|b|c|d, motion=off,
// design=1|2|3|4, layout=tiles|rows|hero|cardbtn.

const Q = new URLSearchParams(location.search);

// ---------- all the words, in one place ----------
const WORDS = {
  ipad:     { kind: 'ipad', playTwo: 'Play on two iPads', playOne: 'Play on one iPad',
                one: 'One iPad',    two: 'Two iPads',    self: 'This iPad',     other: 'the other iPad',     tagline: 'A games room for two iPads',
              twoText: 'Lay them top edge to top edge. One long table across both screens.' },
  iphone:   { kind: 'iphone', playTwo: 'Play on two iPhones', playOne: 'Play on one iPhone',
              one: 'One iPhone',  two: 'Two iPhones',  self: 'This iPhone',   other: 'the other iPhone',   tagline: 'A games room for two iPhones',
              twoText: 'Lay them top edge to top edge. One long table across both screens.' },
  phone:    { kind: 'iphone', playTwo: 'Play on two phones', playOne: 'Play on one phone',
              one: 'One phone',   two: 'Two phones',   self: 'This phone',    other: 'the other phone',    tagline: 'A games room for two phones',
              twoText: 'Lay them top edge to top edge. One long table across both screens.' },
  tablet:   { kind: 'ipad', playTwo: 'Play on two tablets', playOne: 'Play on one tablet',
                one: 'One tablet',  two: 'Two tablets',  self: 'This tablet',   other: 'the other tablet',   tagline: 'A games room for two tablets',
              twoText: 'Lay them top edge to top edge. One long table across both screens.' },
  computer: { kind: 'ipad', playTwo: 'Play on two screens', playOne: 'Play on this screen',
                one: 'This screen', two: 'Two iPads or iPhones', self: 'This screen', other: 'the other screen', tagline: 'A games room for two iPads',
              twoText: 'Open this page on two of them and lay them top edge to top edge.' },
};
const TEXT = {
  ask: 'How do you want to play?',
  oneText: 'Play on your own, or pass it between two players.',
  twoLine: 'End to end, one long table.',   // the short line on the buttons
  oneLine: 'On your own, or pass it.',
  recommended: 'Recommended',
  sound: (on) => `Sound: ${on ? 'on' : 'off'}`,
  back: 'Back',
  who: "Who's playing?",
  justMe: 'Just me', justMeText: 'Go for a high score, or play the computer.',
  twoOfUs: 'Two of us', twoOfUsText: 'Pass and play, with a player at each end.',
  looking: (w) => `Looking for ${w.other}`,
  lookingSub: (w) => `Open Rec Room on it and tap ${w.two}.`,
  found: 'Found it. Linking\u2026',
  linked: 'Linked. Opening the room.',
  mixed: (otherName) => `Linked to ${otherName}. The table lines up best with two of the same size.`,
  tip: 'Tip: add Rec Room to your Home Screen. The two screens then sit closer together.',
  notFinding: 'Not finding it?',
  backupText: (w) => `Point ${w.other}'s camera at this code, or type the four letters it shows.`,
  qr: 'QR code',
  codeLabel: 'Code from the other screen',
  join: 'Join',
  code: 'KQRM',
};

function detectDevice() {
  const forced = (Q.get('device') || '').toLowerCase();
  if (WORDS[forced]) return forced;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'phone' : 'tablet';
  return 'computer';
}

const DEVICE = detectDevice();
const W = WORDS[DEVICE];
const SCREEN = ['home', 'who', 'pair'].includes(Q.get('screen')) ? Q.get('screen') : 'home';
const STATE = ['looking', 'found', 'linked'].includes(Q.get('state')) ? Q.get('state') : 'looking';

// ---------- timing ----------
const LOOP = 3.4;               // seconds per crossing
const LOOPS = 2;                // one crossing each way, then round again
const CYCLE = LOOP * LOOPS;
// What crosses the seam: the Disc (chosen in round 2).
const SHAPE = 'a';
// Home screen designs: 1 Stripe horizon, 2 Two tone, 3 Sunrise, 4 Supergraphic.
const DESIGNS = { 1: 'Stripe horizon', 2: 'Two tone', 3: 'Sunrise', 4: 'Supergraphic' };
const DESIGN = DESIGNS[Q.get('design')] ? Q.get('design') : '1';
const ONLY_CARD = Q.get('only') === 'card';
// Home screen button layouts (round 3).
const LAYOUTS = { tiles: 'Tiles', rows: 'Rows', hero: 'Hero', cardbtn: 'Card with a button' };
const LAYOUT = LAYOUTS[Q.get('layout')] ? Q.get('layout') : 'tiles';
// Round 4: versions of Tiles in Two tone made from the review comments (?opt=a|b|c|d).
const OPT = ['a', 'b', 'c', 'd'].includes(Q.get('opt')) ? Q.get('opt') : '';
if (OPT) document.documentElement.classList.add('r4', `r4${OPT}`);

const T = Q.get('t');
if (T !== null && !Number.isNaN(parseFloat(T))) {
  document.documentElement.classList.add('frozen');
  document.documentElement.style.setProperty('--t', `${parseFloat(T)}s`);
}
if (Q.get('motion') === 'off') document.documentElement.classList.add('still');
document.documentElement.dataset.device = W.kind;
document.documentElement.dataset.screen = ONLY_CARD ? 'card' : SCREEN;
if (SCREEN === 'home' || ONLY_CARD) document.documentElement.classList.add(`d${ONLY_CARD ? '1' : DESIGN}`);
document.documentElement.dataset.layout = LAYOUT;

// ---------- links keep the other options ----------
function link(changes) {
  const p = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(changes)) { if (v === null) p.delete(k); else p.set(k, v); }
  return `?${p.toString()}`;
}

// ---------- device drawings (millimetres, roughly true size) ----------
const DEV = {
  ipad:   { w: 178, h: 247, bz: 10, rx: 20, mark: 'dot' },
  iphone: { w: 72,  h: 156, bz: 4,  rx: 12, mark: 'pill' },
  // a shorter phone for the small button icons, so a pair end to end is not a thin sliver
  iphoneIcon: { w: 72, h: 120, bz: 4, rx: 11, mark: 'pill' },
};
const iconKind = (kind) => (kind === 'iphone' ? 'iphoneIcon' : kind);
const ROT = { top: 0, right: 90, bottom: 180, left: -90 };
const f = (n) => Math.round(n * 100) / 100;

// One device, drawn upright with its top edge up, then turned so its top edge faces `side`.
function deviceSVG(kind, cx, cy, side, { cls = '', label = '', dots = false } = {}) {
  const d = DEV[kind];
  const x = -d.w / 2, y = -d.h / 2;
  const sx = x + d.bz, sy = y + d.bz, sw = d.w - 2 * d.bz, sh = d.h - 2 * d.bz;
  let mark = '';
  if (d.mark === 'dot') mark = `<circle class="cam" cx="0" cy="${f(y + d.bz / 2)}" r="${f(d.bz * 0.24)}"/>`;
  else mark = `<rect class="pill" x="${f(-d.w * 0.15)}" y="${f(sy + 3)}" width="${f(d.w * 0.3)}" height="${f(d.w * 0.085)}" rx="${f(d.w * 0.0425)}"/>`;
  // the long table line: the logo's three stripes, running the length of the screen
  const lw = d.w * 0.026, gap = d.w * 0.052;
  // devices turned the other way list the stripes in reverse, so red stays on the same side across the seam
  const order = side === 'left' || side === 'bottom' ? ['g', 'o', 'r'] : ['r', 'o', 'g'];
  const mid = `<g class="tline">${order.map((c, i) => `<rect class="tl-${c}" x="${f((i - 1) * gap - lw / 2)}" y="${f(sy)}" width="${f(lw)}" height="${f(sh)}"/>`).join('')}</g>`;
  const ends = '';
  let txt = '';
  if (label) {
    const fs = d.w * (kind === 'ipad' ? 0.085 : 0.115);
    const lw = Math.min(sw * 0.92, label.length * fs * 0.6 + fs * 1.3), lh = fs * 1.75, ly = sy + sh * 0.8;
    txt = `<rect class="devtag" x="${f(-lw / 2)}" y="${f(ly - lh / 2)}" width="${f(lw)}" height="${f(lh)}" rx="${f(lh / 2)}"/>
      <text class="devlabel" x="0" y="${f(ly + fs * 0.36)}" font-size="${f(fs)}" text-anchor="middle">${label}</text>`;
  }
  let wait = '';
  if (dots) {
    const r = d.w * 0.035;
    wait = `<g class="waitdots">${[-1, 0, 1].map((i, n) => `<circle cx="${f(i * r * 3.4)}" cy="0" r="${f(r)}" style="--d:${n * 0.22}s"/>`).join('')}</g>`;
  }
  return `<g class="dev ${cls}" transform="translate(${f(cx)} ${f(cy)}) rotate(${ROT[side]})">
    <rect class="bez" x="${x}" y="${y}" width="${d.w}" height="${d.h}" rx="${d.rx}"/>
    <rect class="scr" x="${sx}" y="${sy}" width="${sw}" height="${sh}" rx="${f(Math.max(2, d.rx - d.bz))}"/>
    ${mid}${ends}${mark}${txt}${wait}
  </g>`;
}

function pieceUse(id, s, rot = 0) {
  return `<g transform="rotate(${rot})"><use href="#pc-${id}" x="${f(-s / 2)}" y="${f(-s / 2)}" width="${f(s)}" height="${f(s)}"/></g>`;
}

const pct = (p) => `${f(p / LOOPS)}%`;   // loop phase (0..100) to cycle percent
let kfCount = 0;
const kfRules = [];

// One crossing each way per cycle. axis 'x' (wide) or 'y' (tall). Positions are relative to the seam centre.
function crossings(axis, fwd, back, ps) {
  return Array.from({ length: LOOPS }, (_, i) => {
    const forward = i % 2 === 0;
    const [a, b] = forward ? fwd : back;
    const name = `cross${++kfCount}`;
    const at = (v) => (axis === 'x' ? `${f(v)}px, 0px` : `0px, ${f(v)}px`);
    const ease = 'animation-timing-function: cubic-bezier(.3,.55,.3,1);';
    kfRules.push(`@keyframes ${name} {
      0%, ${pct(34)} { opacity: 0; transform: translate(${at(a)}) scale(.55); }
      ${pct(40)} { opacity: 1; transform: translate(${at(a)}) scale(1); }
      ${pct(44)} { opacity: 1; transform: translate(${at(a)}) scale(1); ${ease} }
      ${pct(82)} { opacity: 1; transform: translate(${at(b)}) scale(1); }
      ${pct(88)}, 100% { opacity: 0; transform: translate(${at(b)}) scale(1); }
    }`);
    let rot;
    if (axis === 'x') rot = forward ? 0 : 180;
    else rot = forward ? -90 : 90;
    return `<g class="trk p${i}" style="animation-name:${name}; --d:${f(i * LOOP)}s">
      <g transform="rotate(${rot})">${pieceUse(SHAPE, ps)}</g>
    </g>`;
  }).join('');
}

function pieceSize(a, b) {
  const minW = Math.min(DEV[a].w, DEV[b].w);
  return minW * (minW < 100 ? 0.56 : 0.32);
}

// WIDE: two devices end to end, left and right, for the home card.
function wideStage(kind) {
  const d = DEV[kind];
  const s = 0.11 * d.h, m = 0.05 * d.h;
  const Wd = 2 * (m + s) + 2 * d.h, Hd = d.w + 2 * m + (kind === 'iphone' ? 0.3 * d.w : 0);
  const seamX = m + s + d.h, cy = Hd / 2;
  const ps = pieceSize(kind, kind);
  const far = d.h - d.bz - ps * 0.62;
  const html = `<svg class="stage anim" viewBox="0 0 ${f(Wd)} ${f(Hd)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <g class="slide slide-a" style="--s:${f(-s)}px">${deviceSVG(kind, seamX - d.h / 2, cy, 'right')}</g>
    <g class="slide slide-b" style="--s:${f(s)}px">${deviceSVG(kind, seamX + d.h / 2, cy, 'left')}</g>
    <line class="seamglow" x1="${f(seamX)}" y1="${f(cy - d.w * 0.42)}" x2="${f(seamX)}" y2="${f(cy + d.w * 0.42)}"/>
    <g transform="translate(${f(seamX)} ${f(cy)})">${crossings('x', [-d.h / 2, far], [d.h / 2, -far], ps)}</g>
  </svg>`;
  return { html, ar: Wd / Hd };
}

// TALL: this device at the bottom, the other above it turned the other way up.
function tallStage(thisKind, otherKind, state, selfLabel) {
  const a = DEV[thisKind], b = DEV[otherKind];
  const big = Math.max(a.h, b.h);
  const s = 0.15 * big, m = 0.04 * big;
  const Wd = Math.max(a.w, b.w) * 1.5, Hd = m + s + b.h + a.h + m;
  const cx = Wd / 2, seamY = m + s + b.h;
  const ps = pieceSize(thisKind, otherKind);
  const otherCls = state === 'looking' ? 'other seeking' : (state === 'found' ? 'other arriving' : 'other');
  const otherDev = deviceSVG(otherKind, cx, seamY - b.h / 2, 'bottom', { dots: state === 'looking' });
  const selfDev = deviceSVG(thisKind, cx, seamY + a.h / 2, 'top', { cls: 'self', label: state === 'linked' ? '' : selfLabel });
  let extra = '';
  if (state === 'looking') {
    const r0 = a.w * 0.16;
    extra = `<g class="ping" transform="translate(${f(cx)} ${f(seamY + a.bz * 0.5)})">
      ${[0, 1, 2].map((n) => `<path class="ring" style="--d:${f(n * 0.6)}s" d="M ${f(-r0)} 0 A ${f(r0)} ${f(r0)} 0 0 1 ${f(r0)} 0"/>`).join('')}
    </g>`;
  }
  let pieces = '';
  if (state === 'linked') {
    const upFar = b.h - b.bz - ps * 0.62, downFar = a.h - a.bz - ps * 0.62;
    pieces = `<g transform="translate(${f(cx)} ${f(seamY)})">${crossings('y', [a.h / 2, -upFar], [-b.h / 2, downFar], ps)}</g>`;
  }
  const glow = state !== 'looking'
    ? `<line class="seamglow ${state === 'found' ? 'once' : ''}" x1="${f(cx - Math.min(a.w, b.w) * 0.42)}" y1="${f(seamY)}" x2="${f(cx + Math.min(a.w, b.w) * 0.42)}" y2="${f(seamY)}"/>` : '';
  const html = `<svg class="stage anim tall state-${state}" viewBox="0 0 ${f(Wd)} ${f(Hd)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <g class="${otherCls}" style="--s:${f(-s)}px">${otherDev}</g>
    ${selfDev}${extra}${glow}${pieces}
  </svg>`;
  return { html, ar: Wd / Hd };
}

// Small still drawings.
function stillDevice(kind, { pieces = [], people = 0, arrow = false, reserve = true } = {}) {
  const d = DEV[kind];
  const pad = d.h * 0.06;
  const person = d.w * (kind === 'ipad' ? 0.3 : 0.62);
  const top = reserve ? person + pad : pad;      // room for a player at each end, so every drawing is the same size
  const bottom = reserve ? person + pad : pad;
  const Wd = Math.max(d.w, person) + 2 * pad, Hd = top + d.h + bottom;
  const cx = Wd / 2, cy = top + d.h / 2;
  const ps = d.w * (kind === 'ipad' ? 0.3 : 0.46);
  const body = pieces.map(([id, fy]) => `<g transform="translate(${f(cx)} ${f(cy + fy * d.h)})" class="restpiece">${pieceUse(id, ps)}</g>`).join('');
  const who = (y) => `<g class="person" transform="translate(${f(cx)} ${f(y)}) scale(${f(person / 40)})">
      <circle cx="0" cy="-6" r="7.5"/><path d="M -16 18 C -16 4 -8 1 0 1 C 8 1 16 4 16 18 Z"/></g>`;
  let ppl = '';
  if (people >= 1) ppl += who(top + d.h + pad * 0.4 + person / 2);
  if (people === 2) ppl += who(pad * 0.6 + person / 2);
  let arr = '';
  if (arrow) {
    const y0 = cy + d.h * 0.12, y1 = cy - d.h * 0.28;
    arr = `<g class="hintarrow"><line x1="${f(cx)}" y1="${f(y0)}" x2="${f(cx)}" y2="${f(y1)}"/>
      <path d="M ${f(cx - d.w * 0.08)} ${f(y1 + d.w * 0.08)} L ${f(cx)} ${f(y1)} L ${f(cx + d.w * 0.08)} ${f(y1 + d.w * 0.08)}"/></g>`;
  }
  return `<svg class="still" viewBox="0 0 ${f(Wd)} ${f(Hd)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    ${deviceSVG(kind, cx, cy, 'top')}${arr}${body}${ppl}</svg>`;
}

// ---------- the disc, drawn once ----------
const DEFS = `<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false">
<defs>
  <linearGradient id="felt" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#22604a"/><stop offset="1" stop-color="#184b39"/>
  </linearGradient>
</defs>
<symbol id="pc-a" viewBox="0 0 40 40">
  <circle cx="20" cy="20" r="18" style="fill: var(--disc, #ffb62e)"/>
  <circle cx="20" cy="20" r="10.5" fill="none" style="stroke: var(--disc-ring, #f6ebd0)" stroke-width="3.6"/>
</symbol>
</svg>`;

// ---------- pieces of page ----------
const SUNRISE = `<svg class="sunrise" viewBox="0 0 200 104" aria-hidden="true">
  <path d="M 6 104 A 94 94 0 0 1 194 104" fill="none" stroke="#e0472d" stroke-width="15"/>
  <path d="M 25 104 A 75 75 0 0 1 175 104" fill="none" stroke="#f58a2a" stroke-width="15"/>
  <path d="M 44 104 A 56 56 0 0 1 156 104" fill="none" stroke="#ffb62e" stroke-width="15"/>
</svg>`;
const lockup = (size) => `<header class="lockup ${size}">
  ${size === 'big' ? SUNRISE : ''}<div class="lk"><h1 class="wordmark">REC <b>ROOM</b></h1>
  <div class="stripes" aria-hidden="true"><i></i><i></i><i></i></div>
  ${size === 'big' ? `<p class="tagline">${W.tagline}</p>` : ''}</div>
</header>`;

const backBtn = (href) => `<a class="back" href="${href}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4 6.5 10l6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>${TEXT.back}</a>`;

const chevron = `<span class="go" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M7.5 4l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;

// ---------- small button icons ----------
// Two devices end to end, on their sides, with the disc on the seam. live: the disc slides slowly from one to the other.
function iconTwo(realKind, live = false) {
  const kind = iconKind(realKind);
  const d = DEV[kind];
  const m = d.w * 0.07, gap = d.h * 0.02;
  const Wd = 2 * d.h + gap + 2 * m, Hd = d.w + 2 * m;
  const seamX = Wd / 2, cy = Hd / 2;
  const ps = pieceSize(kind, kind) * 1.15;
  let disc = `<g transform="translate(${f(seamX)} ${f(cy)})">${pieceUse(SHAPE, ps)}</g>`;
  if (live) {
    const dx = d.h * 0.5;
    const name = `iconslide${++kfCount}`;
    const ease = 'animation-timing-function: cubic-bezier(.45,0,.3,1);';
    kfRules.push(`@keyframes ${name} {
      0%, 14% { transform: translate(${f(-dx)}px, 0px); ${ease} }
      44%, 64% { transform: translate(${f(dx)}px, 0px); ${ease} }
      94%, 100% { transform: translate(${f(-dx)}px, 0px); }
    }`);
    disc = `<g transform="translate(${f(seamX)} ${f(cy)})"><g class="islide" style="animation-name:${name}">${pieceUse(SHAPE, ps)}</g></g>`;
  }
  return `<svg class="ico two ${live ? 'live' : ''}" viewBox="0 0 ${f(Wd)} ${f(Hd)}" aria-hidden="true">
    ${deviceSVG(kind, seamX - gap / 2 - d.h / 2, cy, 'right')}${deviceSVG(kind, seamX + gap / 2 + d.h / 2, cy, 'left')}${disc}</svg>`;
}
// One device, upright, with the disc resting on it. Drawn at the same height as the pair; the icon slot keeps the text lined up.
function iconOne(realKind) {
  const kind = iconKind(realKind);
  const d = DEV[kind];
  const m = d.w * 0.07;
  const Hd = d.w + 2 * m;           // same height as the pair icon
  const sc = (Hd - 2 * m) / d.h;     // the upright device fits that height
  const Wd = d.w * sc + 2 * m;
  const ps = pieceSize(kind, kind) * 1.15 * sc;
  return `<svg class="ico one" viewBox="0 0 ${f(Wd)} ${f(Hd)}" aria-hidden="true">
    <g transform="translate(${f(Wd / 2)} ${f(Hd / 2)}) scale(${f(sc)})">${deviceSVG(kind, 0, 0, 'top')}</g>
    <g transform="translate(${f(Wd / 2)} ${f(Hd / 2 + d.h * sc * 0.2)})">${pieceUse(SHAPE, ps)}</g></svg>`;
}

const recTag = `<span class="rec">${TEXT.recommended}</span>`;

// A button that goes somewhere. kind: 'a' (the main choice) or 'b' (the other one).
function key(kindCls, extraCls, href, inner, label) {
  return `<button class="key key-${kindCls} ${extraCls}" type="button" data-href="${href}"${label ? ` aria-label="${label}"` : ''}>${inner}</button>`;
}

function homeChoices() {
  const toPair = link({ screen: 'pair' }), toWho = link({ screen: 'who' });
  if (LAYOUT === 'tiles' || LAYOUT === 'rows') {
    const live = LAYOUT === 'rows';
    return `<div class="keys ${LAYOUT}">
      ${key('a', 'big', toPair, `<span class="k-icon">${iconTwo(W.kind, live)}</span>
        <span class="k-text"><span class="k-head"><span class="k-title">${W.two}</span>${recTag}</span><span class="k-line">${TEXT.twoLine}</span></span>${chevron}`)}
      ${key('b', 'big', toWho, `<span class="k-icon">${iconOne(W.kind)}</span>
        <span class="k-text"><span class="k-head"><span class="k-title">${W.one}</span></span><span class="k-line">${TEXT.oneLine}</span></span>${chevron}`)}
    </div>`;
  }
  if (LAYOUT === 'hero') {
    const wide = wideStage(W.kind);
    return `<div class="hero-pic" style="--ar:${f(wide.ar)}">${wide.html}</div>
    <div class="keys pills">
      ${key('a', 'pill', toPair, `<span class="k-text"><span class="k-head"><span class="k-title">${W.two}</span>${recTag}</span><span class="k-line">${TEXT.twoLine}</span></span>${chevron}`)}
      ${key('b', 'pill', toWho, `<span class="k-text"><span class="k-head"><span class="k-title">${W.one}</span></span><span class="k-line">${TEXT.oneLine}</span></span>${chevron}`)}
    </div>`;
  }
  // cardbtn: a flat panel that explains, with one button in it; the other button under it
  const wide = wideStage(W.kind);
  return `<div class="keys cardbtn">
    <div class="panel">
      <div class="p-head"><h3>${W.two}</h3>${recTag}</div>
      <div class="hero-pic small" style="--ar:${f(wide.ar)}">${wide.html}</div>
      <p class="p-line">${TEXT.twoLine}</p>
      ${key('a', 'pill solo', toPair, `<span class="k-title">${W.playTwo}</span>${chevron}`)}
    </div>
    <div class="other-choice">
      ${key('b', 'pill solo', toWho, `<span class="k-title">${W.playOne}</span>${chevron}`)}
      <p class="o-line">${TEXT.oneLine}</p>
    </div>
  </div>`;
}

function homeScreen() {
  return `<main class="screen home">
    ${lockup('big')}
    <section class="middle">
    <h2 class="ask">${TEXT.ask}</h2>
    ${homeChoices()}
    </section>
    <footer class="foot"><button class="quiet sound" type="button" aria-pressed="true">${TEXT.sound(true)}</button></footer>
    <div class="band" aria-hidden="true"><i></i><i></i><i></i></div>
  </main>`;
}

// Board helper: only the big card, filling the frame.
function cardOnly() {
  const wide = wideStage(W.kind);
  return `<main class="cardonly"><div class="card main">
    <div class="card-head"><h3>${W.two}</h3><span class="rec">${TEXT.recommended}</span></div>
    <div class="stagebox wide" style="--ar:${f(wide.ar)}">${wide.html}</div>
    <div class="card-foot"><p>${W.twoText}</p>${chevron}</div>
  </div></main>`;
}

function whoScreen() {
  return `<main class="screen who">
    <div class="topbar">${backBtn(link({ screen: 'home' }))}${lockup('small')}<span class="topspace"></span></div>
    <div class="who-head"><h2 class="title">${W.one}</h2><p class="ask">${TEXT.who}</p></div>
    <div class="pair-cards">
      <a class="card choice" href="${link({ screen: 'who', pick: 'solo' })}">
        <div class="pic">${stillDevice(W.kind, { pieces: [[SHAPE, 0.22]], people: 1, arrow: true })}</div>
        <div class="choice-text"><h3>${TEXT.justMe}</h3><p>${TEXT.justMeText}</p></div>
      </a>
      <a class="card choice" href="${link({ screen: 'who', pick: 'duo' })}">
        <div class="pic">${stillDevice(W.kind, { pieces: [[SHAPE, 0.24], [SHAPE, -0.24]], people: 2 })}</div>
        <div class="choice-text"><h3>${TEXT.twoOfUs}</h3><p>${TEXT.twoOfUsText}</p></div>
      </a>
    </div>
  </main>`;
}

function pairScreen() {
  const mixed = Q.get('note') === 'mixed';
  const otherKind = mixed ? (W.kind === 'ipad' ? 'iphone' : 'ipad') : W.kind;
  const tall = tallStage(W.kind, otherKind, STATE, W.self);
  const next = { looking: 'found', found: 'linked', linked: 'looking' }[STATE];
  const status = { looking: TEXT.looking(W), found: TEXT.found, linked: TEXT.linked }[STATE];
  const icon = STATE === 'linked'
    ? '<svg class="tick" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9"/><path d="M5.6 10.4l3 3 5.8-6.4"/></svg>'
    : '<i class="beacon" aria-hidden="true"></i>';
  const otherName = otherKind === 'iphone' ? 'an iPhone' : 'an iPad';
  const backup = Q.get('backup') === '1';
  return `<main class="screen pair ${backup ? 'with-backup' : ''}">
    <div class="topbar">${backBtn(link({ screen: 'home', state: null, backup: null, note: null }))}${lockup('small')}<span class="topspace"></span></div>
    <h2 class="title">${W.two}</h2>
    <a class="stagebox tall" href="${link({ state: next })}" aria-label="Show the next step" style="--ar:${f(tall.ar)}">${tall.html}</a>
    <div class="statusbox state-${STATE}" role="status">
      <p class="status">${icon}<span>${status}</span></p>
      ${STATE === 'looking' ? `<p class="sub">${TEXT.lookingSub(W)}</p>` : ''}
    </div>
    ${mixed ? `<p class="note"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.6"/><path d="M10 9v5M10 6.2v.1"/></svg><span>${TEXT.mixed(otherName)}</span></p>` : ''}
    <div class="chip" aria-label="${W.self}, code ${TEXT.code.split('').join(' ')}"><span>${W.self}</span><b>${TEXT.code}</b></div>
    ${Q.get('tip') === 'home' ? `<p class="tipcard"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="3.5"/><path d="M10 6.5v7M6.5 10h7"/></svg><span>${TEXT.tip}</span></p>` : ''}
    ${STATE === 'linked' ? '' : `
    <details class="backup" ${backup ? 'open' : ''}>
      <summary>${TEXT.notFinding}<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7.5l5 5 5-5"/></svg></summary>
      <div class="backup-body">
        <div class="qr" role="img" aria-label="${TEXT.qr}"><i></i><i></i><i></i><span>${TEXT.qr}</span></div>
        <div class="join">
          <p>${TEXT.backupText(W)}</p>
          <label class="sr" for="code">${TEXT.codeLabel}</label>
          <div class="join-row"><input id="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD"><button class="main-btn" type="button">${TEXT.join}</button></div>
        </div>
      </div>
    </details>`}
  </main>`;
}

const app = document.getElementById('app');
const html = ONLY_CARD ? cardOnly() : SCREEN === 'who' ? whoScreen() : SCREEN === 'pair' ? pairScreen() : homeScreen();
const style = document.createElement('style');
style.textContent = kfRules.join('\n');
document.head.appendChild(style);
app.innerHTML = DEFS + html;

const snd = app.querySelector('.sound');
if (snd) snd.addEventListener('click', () => {
  const on = snd.getAttribute('aria-pressed') !== 'true';
  snd.setAttribute('aria-pressed', String(on));
  snd.textContent = TEXT.sound(on);
});
const code = app.querySelector('#code');
if (code) code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
// Mock only: the two who-cards and Join have nowhere to go yet.
app.querySelectorAll('.card.choice').forEach((a) => a.addEventListener('click', (e) => e.preventDefault()));
// The home buttons are real buttons; they lead to the next mock screen.
app.querySelectorAll('.key[data-href]').forEach((b) => b.addEventListener('click', () => { location.href = b.dataset.href; }));

// Design 4: the stripe band starts under the wordmark, so place it from the wordmark's real position.
function placeBand() {
  const band = app.querySelector('.band'), st = app.querySelector('.home .lockup .stripes');
  if (!band || !st || DESIGN !== '4') return;
  const r = st.getBoundingClientRect();
  band.style.setProperty('--band-top', `${Math.round(r.top)}px`);
  band.style.setProperty('--band-left', `${Math.round(r.left)}px`);
}
placeBand();
addEventListener('resize', placeBand);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeBand);

// Review aid: ?check=1 reports to the page around it whether anything on the home screen overlaps or runs off the screen.
if (Q.get('check') === '1' && SCREEN === 'home') {
  const report = () => {
    const sel = ['.lockup .lk', '.ask', '.middle > .hero-pic', '.keys.tiles', '.keys.rows', '.keys.pills', '.panel', '.other-choice', '.foot'];
    const boxes = sel.flatMap((s) => [...app.querySelectorAll(s)].map((el) => ({ s, r: el.getBoundingClientRect() })));
    const keys = [...app.querySelectorAll('.key')].map((el) => el.getBoundingClientRect());
    const probs = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      if (boxes[i].s === '.panel' && boxes[j].s === '.other-choice') { if (a.bottom > b.top + 1) probs.push('panel/other'); continue; }
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) probs.push(`${boxes[i].s} x ${boxes[j].s}`);
    }
    for (const b of [...boxes.map((x) => x.r), ...keys]) if (b.bottom > innerHeight + 1 || b.right > innerWidth + 1 || b.left < -1 || b.top < -1) probs.push('off screen');
    if (document.documentElement.scrollHeight > innerHeight + 1) probs.push('scrolls');
    const tallest = Math.max(...keys.map((k) => k.height));
    const msg = (`${innerWidth}x${innerHeight} ${LAYOUT} d${DESIGN} ${W.kind}: ${probs.length ? [...new Set(probs)].join(', ') : 'ok'} (tallest button ${Math.round(tallest)}px, ${Math.round(100 * tallest / innerHeight)}% of the height)`);
    console.log(`CHECK ${msg}`);
    if (parent !== window) parent.postMessage(msg, '*');
  };
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => setTimeout(report, 300));
}
