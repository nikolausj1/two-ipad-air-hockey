// Rec Room menu look: Showroom (concepts-2/claude-2.html as a module; CONTRACT-menu.md).
// One game at a time in front of enormous cropped type on a paper-white studio, a Play button for
// the game in focus, six thumbnails at the foot. A swipe on the empty space around the model changes
// the game; a drag that starts on the model spins it (the kit's own `drag`, confined by a hit test
// of the model's drawn pixels at pointer-down). Only the Play button picks.

const STILL_ZOOM = 1.12;
// Per game camera: pitch/zoom are added to the model's own frame; zoom 1 fits its sphere.
const TUNE = {
  shuffleboard: { pitch: 0.2, zoom: 1.0 },
  darts: { pitch: 0, zoom: 1.1 },
  bowling: { pitch: 0.06, zoom: 0.95 },
  cornhole: { pitch: 0.04, zoom: 0.95 },
  alley: { pitch: 0.05, zoom: 1.13 },
  hoops: { pitch: 0, zoom: 1.0 },
};

let hintDone = false; // the first-time hint is said once per page load

const CSS = `
@@ {
  --paper: #f2f0eb; --paper-deep: #e6e3dc; --ink: #141414; --ink-soft: #4d4a44; --accent: #b78916;
  --cond: "Avenir Next Condensed", "Futura Condensed ExtraBold", "Futura", "Arial Narrow", "Helvetica Neue", sans-serif;
  --sans: "Avenir Next", "Helvetica Neue", system-ui, sans-serif;
  --pad: 20px;
  color: var(--ink); font-family: var(--sans); -webkit-font-smoothing: antialiased; overflow: hidden;
  background:
    radial-gradient(ellipse 85% 42% at 50% 38%, #fbfaf7 0%, rgba(251,250,247,0) 100%),
    linear-gradient(180deg, var(--paper) 0%, var(--paper-deep) 100%);
  -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; outline: none;
}
@@ *, @@ *::before, @@ *::after { box-sizing: border-box; }
@@ button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; }
@@ :focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; border-radius: 2px; }
@@ .sr-page { position: absolute; inset: 0; display: flex; flex-direction: column; max-width: 1000px; margin: 0 auto; overflow: hidden;
  padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px); }

@@ .sr-head { display: grid; grid-template-columns: 1fr auto 1fr; align-items: start; gap: 8px; padding: 8px var(--pad) 0; flex: none; position: relative; z-index: 5; }
@@ .sr-back { min-height: 44px; min-width: 44px; display: inline-flex; align-items: center; gap: 6px; justify-self: start;
  font-size: 15px; font-weight: 600; letter-spacing: .01em; margin-left: -8px; padding: 0 8px; }
@@ .sr-back svg { width: 9px; height: 15px; }
@@ .sr-brand { text-align: center; padding-top: 7px; }
@@ .sr-word { font-family: var(--cond); font-weight: 800; font-size: 21px; letter-spacing: .015em; line-height: 1; margin: 0; }
@@ .sr-title { margin: 0; padding-top: 7px; justify-self: end; text-align: right; font-size: 11px; line-height: 1.25; font-weight: 600; letter-spacing: .02em; max-width: 7.5em; }
@@ .sr-status { flex: none; margin: 2px var(--pad) 0; text-align: center; font-size: 12px; font-weight: 600; letter-spacing: .03em; color: var(--ink-soft); line-height: 1.3; }
@@ .sr-status[hidden] { display: none; }

@@ .sr-stage { position: relative; flex: 1 1 0; min-height: 190px; margin-top: 2px; touch-action: none; overflow: hidden;
  -webkit-mask-image: linear-gradient(180deg, #000 0, #000 88%, transparent 100%); mask-image: linear-gradient(180deg, #000 0, #000 88%, transparent 100%); }
@@ .sr-slide { position: absolute; inset: 0; display: none; overflow: hidden; }
@@ .sr-slide.on { display: block; }
@@ .sr-type { position: absolute; left: 0; right: 0; top: 7%; bottom: 36%; display: flex; flex-direction: column; align-items: center; justify-content: center;
  pointer-events: none; will-change: transform; font-family: var(--cond); font-weight: 800; text-transform: uppercase; color: var(--ink);
  letter-spacing: -.012em; line-height: .8; white-space: nowrap; opacity: 0; transition: opacity .5s ease; }
@@ .sr-type span { display: block; }
@@ .sr-ready .sr-type { opacity: 1; }
@@ .sr-model { position: absolute; left: 0; right: 0; top: 15%; bottom: 7%; will-change: transform; opacity: 0; transition: opacity .7s ease .1s; }
@@ .sr-model.on { opacity: 1; }
@@ .sr-model canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; -webkit-box-reflect: below -14% linear-gradient(transparent 52%, rgba(0,0,0,.2)); }

@@ .sr-caption { flex: none; padding: 6px var(--pad) 0; position: relative; z-index: 4; }
@@ .sr-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
@@ .sr-label { font-size: 11px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--ink-soft); margin: 0; }
@@ .sr-index { white-space: pre; font: 600 13px/1 var(--sans); font-variant-numeric: tabular-nums; letter-spacing: .06em; margin: 0; overflow: hidden; display: inline-flex; }
@@ .sr-index .n { display: inline-block; }
@@ .sr-index .n.tick { animation: ml-showroom-tick .45s cubic-bezier(.2, .9, .3, 1) both; }
@keyframes ml-showroom-tick { from { transform: translateY(70%); opacity: 0; } to { transform: none; opacity: 1; } }
@@ .sr-rule { position: relative; height: 2px; background: rgba(20,20,20,.14); margin: 8px 0 10px; overflow: hidden; }
@@ .sr-rule i { position: absolute; top: 0; bottom: 0; left: 0; width: calc(100% / 6); background: var(--accent); transition: background-color .4s, transform .5s cubic-bezier(.2, .9, .3, 1); will-change: transform; }
@@ .sr-body { display: flex; flex-direction: column; gap: 10px; }
@@ .sr-name { font-family: var(--cond); font-weight: 800; font-size: 34px; line-height: 1; letter-spacing: .005em; margin: 0; }
@@ .sr-line { margin: 4px 0 0; font-size: 15px; line-height: 1.3; color: var(--ink-soft); min-height: 20px; }
@@ .sr-name, @@ .sr-line { transition: opacity .25s; }
@@ .sr-swap .sr-name, @@ .sr-swap .sr-line { opacity: 0; }

/* the Play button: black on paper, the game's colour in a small tab at the right */
@@ .sr-play { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 14px; width: 100%; min-height: 56px; padding: 0 8px 0 20px;
  background: var(--ink); color: var(--paper); font-family: var(--cond); font-weight: 800; font-size: 24px; letter-spacing: .05em; text-transform: uppercase; line-height: 1;
  border-radius: 3px; box-shadow: 0 10px 22px -12px rgba(20,20,20,.55); transition: transform .15s cubic-bezier(.2, .9, .3, 1), box-shadow .15s; touch-action: manipulation; }
@@ .sr-play:active { transform: scale(.985); box-shadow: 0 4px 10px -8px rgba(20,20,20,.55); }
@@ .sr-play:focus-visible { outline-color: var(--ink); outline-offset: 4px; }
@@ .sr-play-t { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@@ .sr-play-a { flex: none; width: 44px; height: 40px; display: grid; place-items: center; background: var(--accent); color: #fff; border-radius: 2px; transition: background-color .4s; }
@@ .sr-play-a svg { width: 22px; height: 16px; }

@@ .sr-thumbs { flex: none; display: grid; grid-template-columns: repeat(6, 1fr); padding: 8px 10px 0; }
@@ .sr-thumb { position: relative; display: flex; flex-direction: column; align-items: center; min-height: 68px; padding: 0 0 8px; }
@@ .sr-thumb canvas { width: 100%; max-width: 76px; height: 44px; display: block; opacity: .62; transition: opacity .3s; }
@@ .sr-cap { margin-top: 2px; font: 600 10.5px/1.1 var(--cond); letter-spacing: .03em; text-transform: uppercase; color: var(--ink-soft); text-align: center; padding: 0 1px; }
@@ .sr-thumb::after { content: ""; position: absolute; left: 22%; right: 22%; bottom: 0; height: 3px; background: var(--ac, var(--ink)); transform: scaleX(0); transition: transform .35s cubic-bezier(.2, .9, .3, 1); }
@@ .sr-thumb[aria-pressed="true"] canvas { opacity: 1; }
@@ .sr-thumb[aria-pressed="true"] .sr-cap { color: var(--ink); }
@@ .sr-thumb[aria-pressed="true"]::after { transform: scaleX(1); }
@@ .sr-thumb[aria-disabled="true"] { cursor: default; }
@@ .sr-thumb[aria-disabled="true"] .sr-cap { opacity: .6; }
@@ .sr-cap[data-stamp]::after { content: attr(data-stamp); display: block; margin-top: 2px; font-size: .8em; letter-spacing: .02em; text-transform: none; font-weight: 500; }
@@ .sr-thumb[aria-disabled="true"] canvas { opacity: .26; filter: grayscale(.7); }

@@ .sr-foot { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 var(--pad) 8px; min-height: 28px; }
@@ .sr-hint { margin: 0; font-size: 11px; color: var(--ink-soft); letter-spacing: .02em; line-height: 1.25; transition: opacity .5s; }
@@ .sr-hint.gone { opacity: 0; }
@@ .sr-tickets { margin: 0 0 0 auto; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--ink-soft); white-space: nowrap; }
@@ .sr-tickets[hidden] { display: none; }
@@ .sr-tickets b { font-family: var(--cond); font-size: 19px; font-weight: 800; color: var(--ink); letter-spacing: .01em; margin-left: 4px; vertical-align: -1px; }
@@ .sr-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

@@ .sr-nogl .sr-model { display: none; }
@@ .sr-nogl .sr-type { bottom: 0; }
@@ .sr-nogl .sr-thumbs { grid-template-columns: repeat(3, 1fr); gap: 6px; padding: 8px var(--pad) 8px; }
@@ .sr-nogl .sr-thumb { min-height: 48px; justify-content: center; padding: 6px 4px 9px; }
@@ .sr-nogl .sr-thumb canvas { display: none; }
@@ .sr-nogl .sr-cap { font-size: 14px; margin: 0; }

@media (min-width: 600px) {
  @@ { --pad: 44px; }
  @@ .sr-head { padding-top: 14px; }
  @@ .sr-word { font-size: 34px; }
  @@ .sr-title { font-size: 15px; padding-top: 12px; max-width: none; white-space: nowrap; }
  @@ .sr-brand { padding-top: 10px; }
  @@ .sr-back { font-size: 18px; } @@ .sr-back svg { width: 11px; height: 18px; }
  @@ .sr-status { font-size: 15px; }
  @@ .sr-caption { padding-top: 12px; }
  @@ .sr-label { font-size: 13px; } @@ .sr-index { font-size: 17px; }
  @@ .sr-rule { margin: 12px 0 16px; }
  @@ .sr-body { gap: 16px; }
  @@ .sr-name { font-size: 62px; } @@ .sr-line { font-size: 20px; margin-top: 8px; }
  @@ .sr-play { min-height: 72px; padding: 0 10px 0 28px; font-size: 30px; }
  @@ .sr-play-a { width: 56px; height: 52px; } @@ .sr-play-a svg { width: 26px; height: 19px; }
  @@ .sr-thumbs { padding: 14px 34px 0; gap: 10px; }
  @@ .sr-thumb { min-height: 118px; padding-bottom: 12px; }
  @@ .sr-thumb canvas { height: 84px; max-width: 128px; }
  @@ .sr-cap { font-size: 14px; margin-top: 4px; }
  @@ .sr-thumb::after { height: 4px; }
  @@ .sr-foot { padding-bottom: 12px; }
  @@ .sr-hint { font-size: 13px; } @@ .sr-tickets { font-size: 13px; } @@ .sr-tickets b { font-size: 26px; }
}
/* wide enough for the name and the button side by side (an iPad on its side) */
@media (min-width: 1000px) {
  @@ .sr-body { flex-direction: row; align-items: flex-end; justify-content: space-between; gap: 28px; }
  @@ .sr-text { min-width: 0; }
  @@ .sr-play { width: auto; flex: none; min-width: 320px; }
}
/* a short, wide root (an iPad on its side): tighten the foot so the model keeps room */
@media (min-width: 600px) and (max-height: 820px) {
  @@ .sr-head { padding-top: 8px; }
  @@ .sr-rule { margin: 8px 0 10px; }
  @@ .sr-name { font-size: 48px; } @@ .sr-line { font-size: 18px; margin-top: 4px; }
  @@ .sr-play { min-height: 64px; }
  @@ .sr-thumbs { padding-top: 8px; }
  @@ .sr-thumb { min-height: 92px; padding-bottom: 8px; }
  @@ .sr-thumb canvas { height: 58px; max-width: 100px; }
  @@ .sr-foot { padding-bottom: 6px; }
}
@media (prefers-reduced-motion: reduce) {
  @@ .sr-index .n.tick { animation: none; }
  @@ .sr-type, @@ .sr-model, @@ .sr-thumb::after, @@ .sr-rule i, @@ .sr-name, @@ .sr-line, @@ .sr-thumb canvas, @@ .sr-play, @@ .sr-hint { transition: none; }
}
`.replaceAll('@@', '.ml-showroom');

const ARROW = '<svg viewBox="0 0 22 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 8h18M13 1.5 19.5 8 13 14.5"/></svg>';
const CHEV = '<svg viewBox="0 0 9 15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 1.5 1.5 7.5l6 6"/></svg>';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function mount(root, ctx) {
  const minis = ctx.minis || null;
  const reduced = () => !!(ctx.reduced && ctx.reduced());
  root.classList.add('ml-root', 'ml-showroom');
  if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');

  const style = el('style');
  style.textContent = CSS;
  root.appendChild(style);

  const page = el('div', 'sr-page');
  if (!minis) page.classList.add('sr-nogl');
  root.appendChild(page);

  // ---- fixed chrome
  const head = el('header', 'sr-head');
  const back = el('button', 'sr-back');
  back.type = 'button';
  back.innerHTML = CHEV;
  const backText = el('span', null, 'Back');
  back.appendChild(backText);
  const brand = el('div', 'sr-brand');
  brand.appendChild(el('p', 'sr-word', 'REC ROOM'));
  const title = el('h1', 'sr-title');
  head.append(back, brand, title);
  const status = el('p', 'sr-status');
  status.hidden = true;
  const stage = el('main', 'sr-stage');
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', 'Games');
  const caption = el('section', 'sr-caption');
  const row = el('div', 'sr-row');
  const label = el('p', 'sr-label', "Tonight's game");
  const index = el('p', 'sr-index');
  row.append(label, index);
  const rule = el('div', 'sr-rule');
  const ruleFill = el('i');
  rule.appendChild(ruleFill);
  const body = el('div', 'sr-body');
  const text = el('div', 'sr-text');
  const nameEl = el('p', 'sr-name');
  const lineEl = el('p', 'sr-line');
  text.append(nameEl, lineEl);
  const play = el('button', 'sr-play');
  play.type = 'button';
  const playT = el('span', 'sr-play-t');
  const playA = el('span', 'sr-play-a');
  playA.setAttribute('aria-hidden', 'true');
  playA.innerHTML = ARROW;
  play.append(playT, playA);
  body.append(text, play);
  caption.append(row, rule, body);
  const thumbsEl = el('nav', 'sr-thumbs');
  thumbsEl.setAttribute('aria-label', 'Choose a game');
  const foot = el('div', 'sr-foot');
  const hint = el('p', 'sr-hint', 'Swipe beside it for the next game. Drag it to spin.');
  if (hintDone) hint.classList.add('gone');
  const tickets = el('p', 'sr-tickets');
  tickets.setAttribute('aria-label', 'Tickets tonight');
  tickets.append('Tickets');
  const ticketsN = el('b');
  tickets.appendChild(ticketsN);
  foot.append(hint, tickets);
  const live = el('div', 'sr-live');
  live.setAttribute('aria-live', 'polite');
  page.append(head, status, stage, caption, thumbsEl, foot);
  root.appendChild(live);

  const meas = el('span');
  meas.setAttribute('aria-hidden', 'true');
  meas.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;left:-9999px;top:0;font:800 100px/1 var(--cond);letter-spacing:-.012em;text-transform:uppercase';
  root.appendChild(meas);

  // ---- state
  let st = null;
  let sig = '';
  let games = []; // state.games as last built
  let slides = []; // { i, g, el, type, model, cv, view }
  let thumbs = []; // { i, b, cv, cap, view }
  let cur = -1; // the game in focus
  let paused = false;
  let disposed = false;
  let anims = [];
  let outgoing = []; // slides still showing while they leave
  let captionTimer = 0;
  let lastIdx = -1;
  let ro = null;

  const ok = (i) => !!(games[i] && games[i].ok);
  const stepFrom = (i, dir) => {
    const n = games.length;
    for (let k = 1; k <= n; k++) {
      const j = (((i + dir * k) % n) + n) % n;
      if (j !== i && ok(j)) return j;
    }
    return -1;
  };

  function say(msg) { live.textContent = msg; }

  // ---- building (once per list of games)
  function teardown() {
    for (const s of slides) { if (s.view) s.view.dispose(); }
    for (const t of thumbs) { if (t.view) t.view.dispose(); }
    slides = []; thumbs = [];
    stage.textContent = '';
    thumbsEl.textContent = '';
  }

  function build() {
    teardown();
    slides = games.map((g, i) => {
      const e = el('section', 'sr-slide');
      e.setAttribute('aria-roledescription', 'slide');
      e.setAttribute('aria-label', g.name + ', ' + (i + 1) + ' of ' + games.length);
      const type = el('div', 'sr-type');
      type.setAttribute('aria-hidden', 'true');
      for (const w of g.name.toUpperCase().split(/\s+/)) type.appendChild(el('span', null, w));
      const model = el('div', 'sr-model');
      const cv = el('canvas');
      cv.setAttribute('aria-hidden', 'true');
      model.appendChild(cv);
      e.append(type, model);
      stage.appendChild(e);
      return { i, g, el: e, type, model, cv, view: null, off: { t: 0, m: 0 } };
    });
    thumbs = games.map((g, i) => {
      const b = el('button', 'sr-thumb');
      b.type = 'button';
      b.dataset.id = g.id;
      b.style.setProperty('--ac', g.accent);
      const cv = el('canvas');
      cv.setAttribute('aria-hidden', 'true');
      const cap = el('span', 'sr-cap');
      b.append(cv, cap);
      b.addEventListener('click', () => { if (ok(i) && i !== cur) go(i, i > cur ? 1 : -1); });
      thumbsEl.appendChild(b);
      return { i, b, cv, cap, view: null };
    });
    if (minis) {
      thumbs.forEach((t) => {
        const tune = TUNE[t.b.dataset.id] || {};
        try {
          t.view = minis.view(t.cv, { game: t.b.dataset.id, mode: 'still', light: 'studio', frame: 'whole', zoom: STILL_ZOOM, yaw: 0, pitch: tune.pitch || 0 });
          if (paused) t.view.pause();
        } catch (e) { t.view = null; }
      });
    }
    cur = -1;
    lastIdx = -1;
    fitType();
  }

  function bigView(s) {
    if (s.view || !minis) return;
    const tune = TUNE[s.g.id] || {};
    try {
      s.view = minis.view(s.cv, {
        game: s.g.id, mode: 'float', playing: false, drag: true, light: 'studio', frame: 'whole',
        yaw: 0, pitch: tune.pitch || 0, zoom: tune.zoom || 1, phase: s.i * 0.7,
      });
    } catch (e) { s.view = null; return; }
    s.model.classList.add('on');
    if (paused) s.view.pause();
  }

  function play_(s, on) {
    if (s.view) s.view.set({ playing: !!on && !reduced() });
  }

  // ---- giant type: sized so the widest line runs a little past both edges
  function fitType() {
    const W = stage.clientWidth, H = stage.clientHeight * 0.86;
    if (!W) return;
    for (const s of slides) {
      const lines = [...s.type.children];
      let wMax = 1;
      for (const l of lines) { meas.textContent = l.textContent; wMax = Math.max(wMax, meas.getBoundingClientRect().width); }
      let size = (W * 1.1) / wMax * 100;
      size = Math.min(size, (H * 0.78) / (lines.length * 0.8));
      s.type.style.fontSize = size + 'px';
    }
  }

  // ---- focus
  function setCaption(i, instant) {
    const g = games[i];
    clearTimeout(captionTimer);
    const apply = () => {
      nameEl.textContent = g.name;
      lineEl.textContent = g.line;
      playT.textContent = 'Play ' + g.name;
      play.setAttribute('aria-label', 'Play ' + g.name);
      ruleFill.style.backgroundColor = g.accent;
      root.style.setProperty('--accent', g.accent);
      caption.classList.remove('sr-swap');
    };
    if (instant || reduced() || lastIdx < 0) apply();
    else { caption.classList.add('sr-swap'); captionTimer = setTimeout(apply, 140); }
    ruleFill.style.transform = 'translateX(' + i * 100 + '%)';
    const txt = String(i + 1).padStart(2, '0') + ' / ' + String(games.length).padStart(2, '0');
    if (lastIdx !== i) {
      index.setAttribute('aria-label', 'Game ' + (i + 1) + ' of ' + games.length);
      index.textContent = '';
      const a = el('span', 'n', txt.slice(0, 2));
      a.setAttribute('aria-hidden', 'true');
      const b = el('span', null, txt.slice(2));
      b.setAttribute('aria-hidden', 'true');
      index.append(a, b);
      if (lastIdx >= 0 && !reduced()) a.classList.add('tick');
    }
    lastIdx = i;
    thumbs.forEach((t, k) => t.b.setAttribute('aria-pressed', String(k === i)));
  }

  function stopAnims() {
    for (const a of anims) { try { a.cancel(); } catch (e) { /* done */ } }
    anims = [];
    for (const s of outgoing) { s.type.style.opacity = ''; s.model.style.opacity = ''; if (s.i !== cur) { s.el.classList.remove('on'); play_(s, false); } }
    outgoing = [];
  }

  /** Bring game i into focus. dir: +1 the new one arrives from the right, -1 from the left; 0 cuts. */
  function go(i, dir, announce = true) {
    if (i < 0 || i >= slides.length || !ok(i) || i === cur) return;
    const W = stage.clientWidth || 1;
    const old = cur >= 0 ? slides[cur] : null;
    const nw = slides[i];
    stopAnims();
    cur = i;
    bigView(nw);
    nw.el.classList.add('on');
    play_(nw, !paused);
    setCaption(i, !old);
    const animate = old && dir && !reduced();
    // clear any live finger-follow offsets on the incoming one
    const oldOff = old ? { t: old.off.t, m: old.off.m } : null;
    if (old) { old.type.style.transform = ''; old.model.style.transform = ''; old.off.t = old.off.m = 0; }
    if (old) {
      if (animate) {
        outgoing = [old];
        const ease = 'cubic-bezier(.2, .9, .3, 1)';
        const mk = (e, from, to, fo, tf, ms) => e.animate(
          [{ transform: `translate3d(${from}px,0,0)`, opacity: fo }, { transform: `translate3d(${to}px,0,0)`, opacity: tf }],
          { duration: ms, easing: ease, fill: 'none' });
        const a1 = mk(old.type, oldOff.t, -dir * W * 0.42, 1, 0, 420);
        const a2 = mk(old.model, oldOff.m, -dir * W * 0.16, 1, 0, 420);
        const a3 = mk(nw.type, dir * W * 0.42, 0, 0, 1, 560);
        const a4 = mk(nw.model, dir * W * 0.16, 0, 0, 1, 560);
        // fill none: the outgoing slide would snap back for a frame at the end, so it hides itself first
        old.type.style.opacity = '0'; old.model.style.opacity = '0';
        a1.onfinish = () => {
          old.type.style.opacity = ''; old.model.style.opacity = '';
          if (old.i !== cur) { old.el.classList.remove('on'); play_(old, false); }
          outgoing = outgoing.filter((x) => x !== old);
        };
        anims = [a1, a2, a3, a4];
      } else {
        old.el.classList.remove('on');
        play_(old, false);
      }
    }
    if (announce) say(games[i].name + ', ' + (i + 1) + ' of ' + games.length + ', in focus');
  }

  function swipe(dir) {
    const j = stepFrom(cur, dir);
    if (j >= 0) { go(j, dir); touched(); }
  }

  function touched() {
    if (hintDone) return;
    hintDone = true;
    hint.classList.add('gone');
  }

  // ---- play: the only thing that picks
  play.addEventListener('click', () => {
    if (cur < 0 || !ok(cur)) return;
    ctx.pick(games[cur].id);
  });
  back.addEventListener('click', () => ctx.back());

  // ---- keys
  root.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); swipe(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); swipe(1); }
  });

  // ---- touch: is the finger on the model or on dead space?
  let ctx2d = null;
  let ctx2dFor = null;
  /** True when the pixel under (cx, cy), or one of four near it, is drawn model (alpha over 16). */
  function onModel(cx, cy) {
    const s = slides[cur];
    if (!s) return false;
    const c = s.cv;
    const r = c.getBoundingClientRect();
    if (!r.width || !r.height || cx < r.left - 14 || cx > r.right + 14 || cy < r.top - 14 || cy > r.bottom + 14) return false;
    if (ctx2dFor !== c) {
      ctx2dFor = c;
      try { ctx2d = c.getContext('2d', { willReadFrequently: true }); } catch (e) { ctx2d = null; }
    }
    const kx = c.width / r.width, ky = c.height / r.height;
    if (ctx2d && c.width && c.height) {
      const pad = 14; // CSS px: near misses at the edge count as the model
      const pts = [[0, 0], [pad, 0], [-pad, 0], [0, pad], [0, -pad]];
      try {
        for (const [dx, dy] of pts) {
          const px = Math.round((cx + dx - r.left) * kx), py = Math.round((cy + dy - r.top) * ky);
          if (px < 0 || py < 0 || px >= c.width || py >= c.height) continue;
          if (ctx2d.getImageData(px, py, 1, 1).data[3] > 16) return true;
        }
        return false;
      } catch (e) { /* unreadable: fall through to the box */ }
    }
    // fallback: a centred box over the middle of the canvas
    const bx = r.left + r.width * 0.2, by = r.top + r.height * 0.15;
    return cx >= bx && cx <= r.right - r.width * 0.2 && cy >= by && cy <= r.bottom - r.height * 0.15;
  }

  let g = null; // the finger down on the stage: { id, x, y, t, onModel, mode }
  function down(e) {
    if (g || (e.pointerType === 'mouse' && e.button !== 0) || cur < 0) return;
    const hit = onModel(e.clientX, e.clientY);
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), onModel: hit, dx: 0, dragging: false };
    if (!hit) {
      e.stopPropagation(); // the kit's drag never hears a press on dead space
      try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    }
  }
  function move(e) {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (g.onModel) {
      if (!g.spun && Math.hypot(dx, dy) > 8) { g.spun = true; touched(); }
      return;
    }
    g.dx = dx;
    if (!g.dragging && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) g.dragging = true;
    if (g.dragging && !reduced()) {
      const s = slides[cur];
      s.off.t = dx * 0.35; s.off.m = dx * 0.12;
      s.type.style.transform = `translate3d(${s.off.t}px,0,0)`;
      s.model.style.transform = `translate3d(${s.off.m}px,0,0)`;
    }
  }
  function up(e) {
    if (!g || e.pointerId !== g.id) return;
    const gg = g;
    g = null;
    if (gg.onModel) return;
    try { stage.releasePointerCapture(e.pointerId); } catch (err) { /* gone */ }
    const dx = e.clientX - gg.x, dy = e.clientY - gg.y;
    const dt = Math.max(1, performance.now() - gg.t);
    const fast = Math.abs(dx) > 20 && Math.abs(dx) / dt > 0.45;
    const swiped = e.type === 'pointerup' && Math.abs(dx) > Math.abs(dy) * 1.2 && (Math.abs(dx) >= 48 || fast);
    if (swiped) {
      const j = stepFrom(cur, dx < 0 ? 1 : -1);
      if (j >= 0) { go(j, dx < 0 ? 1 : -1); touched(); return; }
    }
    settleBack();
  }
  function settleBack() {
    const s = slides[cur];
    if (!s || (!s.off.t && !s.off.m)) return;
    const t0 = s.off.t, m0 = s.off.m;
    s.off.t = s.off.m = 0;
    s.type.style.transform = ''; s.model.style.transform = '';
    if (reduced()) return;
    const o = { duration: 380, easing: 'cubic-bezier(.2, .9, .3, 1)' };
    anims.push(s.type.animate([{ transform: `translate3d(${t0}px,0,0)` }, { transform: 'translate3d(0,0,0)' }], o));
    anims.push(s.model.animate([{ transform: `translate3d(${m0}px,0,0)` }, { transform: 'translate3d(0,0,0)' }], o));
  }
  // capture phase on the stage: runs before the canvas's own (the kit's) listeners
  stage.addEventListener('pointerdown', down, true);
  stage.addEventListener('pointermove', move, true);
  stage.addEventListener('pointerup', up, true);
  stage.addEventListener('pointercancel', up, true);

  // ---- size
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => fitType());
    ro.observe(stage);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!disposed) fitType(); });
  requestAnimationFrame(() => { if (!disposed) page.classList.add('sr-ready'); });

  // ---- update
  function update(state) {
    if (disposed || !state) return;
    st = state;
    backText.textContent = state.backLabel || 'Back';
    title.textContent = state.title || '';
    const line = [state.status, state.message].filter(Boolean).join(' · ');
    status.textContent = line;
    status.hidden = !line;
    if (state.tickets == null) tickets.hidden = true;
    else { tickets.hidden = false; ticketsN.textContent = String(state.tickets); }

    const list = state.games || [];
    const nsig = list.map((x) => [x.id, x.name, x.line, x.accent].join('|')).join('#');
    const rebuilt = nsig !== sig;
    games = list;
    if (rebuilt) {
      sig = nsig;
      build();
    }
    // availability: the thumbnails
    thumbs.forEach((t, i) => {
      const g2 = games[i];
      const on = !!g2.ok;
      t.cap.textContent = g2.name;
      if (on) delete t.cap.dataset.stamp; else t.cap.dataset.stamp = g2.stamp || 'Unavailable';
      t.b.disabled = !on;
      if (on) t.b.removeAttribute('aria-disabled'); else t.b.setAttribute('aria-disabled', 'true');
      t.b.setAttribute('aria-label', on ? g2.name : g2.name + ', ' + (g2.stamp || 'unavailable'));
    });
    if (!games.length) return;
    // focus: the first time, the selected game; later, the next available one if ours went away
    if (cur < 0 || rebuilt) {
      let k = games.findIndex((x) => x.id === state.selected && x.ok);
      if (k < 0) k = games.findIndex((x) => x.ok);
      if (k >= 0) { cur = -1; go(k, 0, false); }
    } else if (!ok(cur)) {
      const j = stepFrom(cur, 1);
      if (j >= 0) go(j, 1);
    }
    thumbs.forEach((t, k) => t.b.setAttribute('aria-pressed', String(k === cur)));
  }

  function pause() {
    paused = true;
    clearTimeout(captionTimer);
    stopAnims();
    g = null;
    for (const s of slides) if (s.view) s.view.pause();
    for (const t of thumbs) if (t.view) t.view.pause();
  }
  function resume() {
    paused = false;
    for (const s of slides) if (s.view) s.view.resume();
    for (const t of thumbs) if (t.view) t.view.resume();
    if (cur >= 0) play_(slides[cur], true);
    fitType();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(captionTimer);
    stopAnims();
    if (ro) ro.disconnect();
    stage.removeEventListener('pointerdown', down, true);
    stage.removeEventListener('pointermove', move, true);
    stage.removeEventListener('pointerup', up, true);
    stage.removeEventListener('pointercancel', up, true);
    teardown();
  }

  return {
    update, pause, resume, dispose,
    get focused() { return cur >= 0 && games[cur] ? games[cur].id : null; },
    get views() { return slides.filter((s) => s.view).length + thumbs.filter((t) => t.view).length; },
  };
}
