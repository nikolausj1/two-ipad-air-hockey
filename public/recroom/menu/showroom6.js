// Rec Room menu look `showroom6`: "Showroom, all six" (concepts-3/showroom-all.html), one tap.
// A paper-white studio with all six games at once. Press a game and it lifts and plays its loop;
// release (a tap) picks it. While idle, one model at a time plays its loop in turn.
// Contract: docs/rec-room/CONTRACT-menu.md.

const CSS = `
.ml-showroom6 {
  --paper: #f2f0eb; --paper-deep: #e6e3dc; --ink: #141414; --ink-soft: #4d4a44; --pad: 16px;
  --cond: "Avenir Next Condensed", "Futura Condensed ExtraBold", "Futura", "Arial Narrow", "Helvetica Neue", sans-serif;
  --sans: "Avenir Next", "Helvetica Neue", system-ui, sans-serif;
  color: var(--ink); font-family: var(--sans); -webkit-font-smoothing: antialiased; box-sizing: border-box;
  background: radial-gradient(ellipse 85% 50% at 50% 42%, #fbfaf7 0%, rgba(251,250,247,0) 100%), linear-gradient(180deg, var(--paper) 0%, var(--paper-deep) 100%);
  -webkit-tap-highlight-color: transparent;
}
.ml-showroom6 *, .ml-showroom6 *::before, .ml-showroom6 *::after { box-sizing: border-box; }
.ml-showroom6 button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; text-align: inherit; }
.ml-showroom6 button:focus-visible { outline: 3px solid var(--ink); outline-offset: -5px; border-radius: 8px; }
.ml-showroom6 .ml6-page { position: absolute; inset: 0; display: flex; flex-direction: column; overflow: hidden;
  padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px); max-width: 1200px; margin: 0 auto; }
.ml-showroom6 .ml6-head { display: grid; grid-template-columns: 1fr auto 1fr; align-items: start; gap: 8px; padding: 8px var(--pad) 0; flex: none; }
.ml-showroom6 .ml6-back { min-height: 44px; min-width: 44px; display: inline-flex; align-items: center; gap: 6px; justify-self: start; font-size: 15px; font-weight: 600; letter-spacing: .01em; margin-left: -8px; padding: 0 8px; }
.ml-showroom6 .ml6-back svg { width: 9px; height: 15px; flex: none; }
.ml-showroom6 .ml6-brand { text-align: center; padding-top: 7px; }
.ml-showroom6 .ml6-word { font-family: var(--cond); font-weight: 800; font-size: 21px; letter-spacing: .015em; line-height: 1; margin: 0; }
.ml-showroom6 .ml6-tag { margin: 3px 0 0; font-size: 10px; letter-spacing: .05em; color: var(--ink-soft); white-space: nowrap; }
.ml-showroom6 .ml6-title { margin: 0; padding-top: 7px; justify-self: end; text-align: right; font-size: 11px; line-height: 1.25; font-weight: 600; letter-spacing: .02em; max-width: 8.5em; }
.ml-showroom6 .ml6-row { flex: none; display: flex; align-items: baseline; justify-content: space-between; padding: 4px var(--pad) 0; min-height: 22px; }
.ml-showroom6 .ml6-label { font-size: 11px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--ink-soft); margin: 0; }
.ml-showroom6 .ml6-tickets { margin: 0 0 0 auto; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--ink-soft); white-space: nowrap; }
.ml-showroom6 .ml6-tickets[hidden] { display: none; }
.ml-showroom6 .ml6-tickets b { font-family: var(--cond); font-size: 19px; font-weight: 800; color: var(--ink); letter-spacing: .01em; margin-left: 4px; vertical-align: -1px; }
.ml-showroom6 .ml6-rule { flex: none; height: 2px; background: rgba(20,20,20,.14); margin: 6px var(--pad) 0; }
.ml-showroom6 .ml6-msg { flex: none; margin: 0; padding: 5px var(--pad) 0; font-size: 12px; line-height: 1.25; font-weight: 600; color: var(--ink); letter-spacing: .01em; }
.ml-showroom6 .ml6-msg[hidden] { display: none; }
.ml-showroom6 .ml6-msg span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ml-showroom6 .ml6-msg span:empty { display: none; }
.ml-showroom6 .ml6-grid { flex: 1 1 0; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: repeat(3, minmax(0, 1fr)); padding: 0 calc(var(--pad) - 6px) 6px; }
.ml-showroom6.ml6-wide .ml6-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); }
.ml-showroom6 .ml6-cell { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 0 6px 4px; touch-action: manipulation;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; border-radius: 8px; overflow: hidden; }
.ml-showroom6 .ml6-shot { position: relative; flex: 1 1 0; min-height: 0; overflow: hidden; }
.ml-showroom6 .ml6-type { position: absolute; left: 0; right: 0; top: 2%; bottom: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
  pointer-events: none; font-family: var(--cond); font-weight: 800; text-transform: uppercase; color: var(--ink); letter-spacing: -.012em; line-height: .8; white-space: nowrap;
  opacity: 0; transition: opacity .5s ease; }
.ml-showroom6 .ml6-type span { display: block; }
.ml-showroom6.ml6-ready .ml6-type { opacity: 1; }
.ml-showroom6 .ml6-model { position: absolute; inset: 8% 0 0 0; opacity: 0; transform-origin: 50% 70%; transition: opacity .7s ease .1s, transform .28s cubic-bezier(.2, .9, .3, 1); }
.ml-showroom6 .ml6-model.ml6-on { opacity: 1; }
.ml-showroom6 .ml6-model canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; pointer-events: none; }
.ml-showroom6 .ml6-cell.ml6-press .ml6-model { transform: scale(1.07) translateY(-2%); transition-duration: .12s; }
.ml-showroom6 .ml6-cap { flex: none; padding: 2px 2px 0; }
.ml-showroom6 .ml6-name { font-family: var(--cond); font-weight: 800; font-size: 21px; line-height: 1; letter-spacing: .005em; margin: 0; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ml-showroom6 .ml6-line { margin: 2px 0 0; font-size: 12px; line-height: 1.25; color: var(--ink-soft); display: block; min-height: 30px; }
.ml-showroom6 .ml6-cell::after { content: ""; position: absolute; left: 8px; width: 28px; bottom: 0; height: 3px; background: var(--ac); transform: scaleX(0); transform-origin: 0 50%; transition: transform .3s cubic-bezier(.2, .9, .3, 1); }
.ml-showroom6 .ml6-cell.ml6-press::after, .ml-showroom6 .ml6-cell.ml6-hot::after { transform: scaleX(1); }
.ml-showroom6 .ml6-stamp { position: absolute; left: 50%; top: 46%; z-index: 2; max-width: 92%; transform: translate(-50%, -50%) rotate(-7deg); pointer-events: none; text-align: center;
  font: 800 11px/1.15 var(--sans); letter-spacing: .14em; text-transform: uppercase; color: var(--ink); padding: 5px 9px; border: 2px solid var(--ink); border-radius: 4px; background: rgba(242,240,235,.82); }
.ml-showroom6 .ml6-cell.ml6-off { cursor: default; }
.ml-showroom6 .ml6-cell.ml6-off .ml6-model, .ml-showroom6 .ml6-cell.ml6-off .ml6-type { opacity: .2; filter: grayscale(1); }
.ml-showroom6.ml6-ready .ml6-cell.ml6-off .ml6-type { opacity: .2; }
.ml-showroom6 .ml6-cell.ml6-off .ml6-cap { opacity: .5; }
.ml-showroom6 .ml6-cell.ml6-off::after { display: none; }
.ml-showroom6.ml6-nogl .ml6-model { display: none; }
.ml-showroom6 .ml6-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.ml-showroom6 .ml6-meas { position: absolute; visibility: hidden; white-space: nowrap; left: -9999px; top: 0; font: 800 100px/1 var(--cond); letter-spacing: -.012em; text-transform: uppercase; pointer-events: none; }

.ml-showroom6.ml6-big { --pad: 40px; }
.ml-showroom6.ml6-big .ml6-head { padding-top: 20px; }
.ml-showroom6.ml6-big .ml6-word { font-size: 34px; } .ml-showroom6.ml6-big .ml6-tag { font-size: 13px; margin-top: 5px; }
.ml-showroom6.ml6-big .ml6-title { font-size: 15px; padding-top: 12px; max-width: none; white-space: nowrap; } .ml-showroom6.ml6-big .ml6-brand { padding-top: 10px; }
.ml-showroom6.ml6-big .ml6-back { font-size: 18px; } .ml-showroom6.ml6-big .ml6-back svg { width: 11px; height: 18px; }
.ml-showroom6.ml6-big .ml6-row { padding-top: 8px; } .ml-showroom6.ml6-big .ml6-label { font-size: 13px; } .ml-showroom6.ml6-big .ml6-tickets { font-size: 13px; } .ml-showroom6.ml6-big .ml6-tickets b { font-size: 26px; }
.ml-showroom6.ml6-big .ml6-rule { margin-top: 8px; }
.ml-showroom6.ml6-big .ml6-msg { font-size: 15px; padding-top: 8px; }
.ml-showroom6.ml6-big .ml6-name { font-size: 32px; } .ml-showroom6.ml6-big .ml6-line { font-size: 16px; margin-top: 3px; min-height: 0; }
.ml-showroom6.ml6-big .ml6-model { inset: 5% 0 0 0; }
.ml-showroom6.ml6-big .ml6-cell { padding: 0 14px 8px; } .ml-showroom6.ml6-big .ml6-grid { padding: 0 calc(var(--pad) - 14px) 10px; }
.ml-showroom6.ml6-big .ml6-cell::after { left: 16px; width: 44px; height: 4px; }
.ml-showroom6.ml6-big .ml6-stamp { font-size: 14px; padding: 7px 12px; }
.ml-showroom6.ml6-wide .ml6-name { font-size: 28px; } .ml-showroom6.ml6-wide .ml6-line { font-size: 15px; min-height: 20px; }
.ml-showroom6.ml6-wide .ml6-head { padding-top: 10px; }
.ml-showroom6.ml6-wide:not(.ml6-big) .ml6-name { font-size: 18px; } .ml-showroom6.ml6-wide:not(.ml6-big) .ml6-line { font-size: 11px; min-height: 0; }
.ml-showroom6.ml6-calm .ml6-type, .ml-showroom6.ml6-calm .ml6-model, .ml-showroom6.ml6-calm .ml6-cell::after { transition: none; }
.ml-showroom6.ml6-calm .ml6-cell.ml6-press .ml6-model { transform: none; }
`;

// Per game: yaw/pitch are added to the model's own frame; zoom 1 fits its sphere.
const TUNE = {
  shuffleboard: { pitch: 0.3, zoom: 0.91 },
  darts: { pitch: 0, zoom: 0.9 },
  bowling: { pitch: 0.1, zoom: 0.81 },
  cornhole: { pitch: 0.12, zoom: 1.0 },
  alley: { pitch: 0.05, zoom: 1.1 },
  hoops: { pitch: 0, zoom: 1.0 },
};

const SPLIT_AT = { shuffleboard: 7, cornhole: 4 };
function splitName(g) {
  const n = String(g.name || '').toUpperCase();
  if (SPLIT_AT[g.id] && n.length > SPLIT_AT[g.id] + 1) return [n.slice(0, SPLIT_AT[g.id]), n.slice(SPLIT_AT[g.id])];
  if (/\s/.test(n)) return n.split(/\s+/).filter(Boolean);
  const h = n.lastIndexOf('-');
  if (h > 0 && h < n.length - 1) return [n.slice(0, h + 1), n.slice(h + 1)];
  return [n];
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export function mount(root, ctx) {
  const style = el('style');
  style.textContent = CSS;
  root.appendChild(style);
  root.tabIndex = -1;

  const page = el('div', 'ml6-page');
  const head = el('div', 'ml6-head');
  const back = el('button', 'ml6-back');
  back.type = 'button';
  back.innerHTML = '<svg viewBox="0 0 9 15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 1.5 1.5 7.5l6 6"/></svg>';
  const backText = el('span', null, 'Back');
  back.appendChild(backText);
  back.addEventListener('click', () => ctx.back());
  const brand = el('div', 'ml6-brand');
  brand.append(el('p', 'ml6-word', 'REC ROOM'), el('p', 'ml6-tag', 'A games room for two iPads'));
  const title = el('h1', 'ml6-title');
  head.append(back, brand, title);

  const row = el('div', 'ml6-row');
  const label = el('p', 'ml6-label', 'Tap a game to play');
  const tickets = el('p', 'ml6-tickets');
  tickets.setAttribute('aria-label', 'Tickets tonight');
  tickets.append('Tickets');
  const ticketN = el('b');
  tickets.appendChild(ticketN);
  row.append(label, tickets);
  const rule = el('div', 'ml6-rule');
  const msg = el('p', 'ml6-msg');
  msg.hidden = true;
  const msgStatus = el('span');
  const msgMessage = el('span');
  msg.append(msgStatus, msgMessage);
  const grid = el('div', 'ml6-grid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Games: tap one to play');
  const live = el('p', 'ml6-sr');
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  const meas = el('span', 'ml6-meas');
  page.append(head, row, rule, msg, grid);
  root.append(page, live, meas);

  let cells = []; // { g, b, type, model, cv, view, press, hover, turn, playing, ok, sx, sy, moved }
  let disposed = false;
  let paused = false;
  let reduce = !!(ctx.reduced && ctx.reduced());
  let state = null;
  let gamesKey = '';
  let turnIdx = 0;
  let turnTimer = 0;
  let viewTimer = 0;
  let fitFrame = 0;
  const minis = ctx.minis;
  if (!minis) root.classList.add('ml6-nogl');
  root.classList.toggle('ml6-calm', reduce);

  function sync(c) {
    if (!c.view || disposed) return;
    const on = !paused && !reduce && c.ok && (c.press || c.hover || c.turn);
    if (c.playing !== on) {
      c.playing = on;
      c.view.set({ playing: on });
    }
  }

  function nextTurn() {
    for (const c of cells) c.turn = false;
    if (!paused && !reduce) {
      const ready = cells.filter((c) => c.view && c.ok);
      if (ready.length) ready[turnIdx++ % ready.length].turn = true;
    }
    cells.forEach(sync);
  }
  function startRound() {
    clearInterval(turnTimer);
    turnTimer = 0;
    if (paused || disposed) return;
    nextTurn();
    if (!reduce) turnTimer = setInterval(nextTurn, 3600);
  }

  function endPress(c) {
    if (!c.press && !c.hover) return;
    c.press = false;
    c.b.classList.remove('ml6-press');
    sync(c);
  }

  function inside(c, e) {
    const r = c.b.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  }

  function build(games) {
    for (const c of cells) {
      if (c.view) {
        try { c.view.dispose(); } catch (e) { /* gone */ }
      }
      c.b.remove();
    }
    cells = games.map((g, i) => {
      const b = el('button', 'ml6-cell');
      b.type = 'button';
      b.dataset.id = g.id;
      b.style.setProperty('--ac', g.accent || '#141414');
      const shot = el('span', 'ml6-shot');
      shot.setAttribute('aria-hidden', 'true');
      const type = el('span', 'ml6-type');
      for (const w of splitName(g)) type.appendChild(el('span', null, w));
      const model = el('span', 'ml6-model');
      const cv = el('canvas');
      model.appendChild(cv);
      shot.append(type, model);
      const stamp = el('span', 'ml6-stamp');
      stamp.hidden = true;
      shot.appendChild(stamp);
      const cap = el('span', 'ml6-cap');
      cap.setAttribute('aria-hidden', 'true');
      const n = el('span', 'ml6-name');
      const l = el('span', 'ml6-line');
      cap.append(n, l);
      b.append(shot, cap);
      grid.appendChild(b);
      const c = { g, i, b, type, model, cv, stamp, n, l, view: null, press: false, hover: false, turn: false, playing: false, ok: true, sx: 0, sy: 0, moved: false, down: false };

      b.addEventListener('pointerdown', (e) => {
        if (!c.ok || (e.pointerType === 'mouse' && e.button !== 0)) return;
        c.down = true; c.moved = false; c.sx = e.clientX; c.sy = e.clientY;
        c.press = true;
        b.classList.add('ml6-press');
        live.textContent = c.g.name;
        sync(c);
      });
      b.addEventListener('pointermove', (e) => {
        if (!c.down) return;
        if (Math.hypot(e.clientX - c.sx, e.clientY - c.sy) > 8 || !inside(c, e)) {
          c.moved = true;
          if (c.press) endPress(c);
        }
      });
      b.addEventListener('pointerup', (e) => {
        const was = c.down;
        const ok = was && !c.moved && c.ok && inside(c, e) && Math.hypot(e.clientX - c.sx, e.clientY - c.sy) <= 8;
        c.down = false;
        endPress(c);
        if (ok && !paused && !disposed) ctx.pick(c.g.id);
      });
      b.addEventListener('pointercancel', () => { c.down = false; c.moved = true; endPress(c); });
      b.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse' && c.ok) { c.hover = true; b.classList.add('ml6-hot'); sync(c); }
      });
      b.addEventListener('pointerleave', () => {
        c.hover = false; b.classList.remove('ml6-hot');
        if (c.down) c.moved = true;
        endPress(c);
        sync(c);
      });
      // Keyboard (Enter / Space) arrives as a click with no pointer.
      b.addEventListener('click', (e) => {
        if (e.detail === 0 && c.ok && !paused && !disposed) ctx.pick(c.g.id);
      });
      return c;
    });
    fit();
    makeViews();
  }

  function makeViews() {
    clearTimeout(viewTimer);
    if (!minis) return;
    const todo = cells.filter((c) => !c.view);
    const step = () => {
      if (disposed) return;
      const c = todo.shift();
      if (!c) return;
      if (c.b.isConnected && minis.ready(c.g.id)) {
        const t = TUNE[c.g.id] || {};
        try {
          c.view = minis.view(c.cv, { game: c.g.id, mode: 'float', playing: false, light: 'studio', frame: 'whole', yaw: t.yaw || 0, pitch: t.pitch || 0, zoom: t.zoom || 1, phase: c.i * 1.7 });
          if (paused) c.view.pause();
          c.model.classList.add('ml6-on');
          if (cells.filter((x) => x.view).length === 1) startRound();
        } catch (err) {
          console.error(err);
        }
      }
      viewTimer = setTimeout(step, 0);
    };
    viewTimer = setTimeout(step, 0);
  }

  // One size for all six words: the largest that lets every line fit its cell.
  function fit() {
    if (disposed || !cells.length) return;
    let size = 1e9;
    for (const c of cells) {
      const box = c.type.parentElement.getBoundingClientRect();
      if (box.width < 4 || box.height < 4) return;
      let wMax = 1;
      for (const w of c.type.children) {
        meas.textContent = w.textContent;
        wMax = Math.max(wMax, meas.getBoundingClientRect().width);
      }
      const lines = c.type.children.length;
      size = Math.min(size, (box.width * 0.98 / wMax) * 100, box.height * 0.5 / 0.8 / Math.max(2, lines) * 1.0 * 2 / 2);
    }
    for (const c of cells) c.type.style.fontSize = size + 'px';
  }
  function scheduleFit() {
    if (fitFrame) return;
    fitFrame = requestAnimationFrame(() => { fitFrame = 0; fit(); });
  }

  const ro = new ResizeObserver(() => {
    const w = root.clientWidth;
    const h = root.clientHeight;
    root.classList.toggle('ml6-big', w >= 600);
    root.classList.toggle('ml6-wide', w > h);
    scheduleFit();
  });
  ro.observe(root);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleFit);
  requestAnimationFrame(() => root.classList.add('ml6-ready'));

  const onVis = () => startRound();
  root.ownerDocument.addEventListener('visibilitychange', onVis);
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const onMq = () => {
    reduce = !!(ctx.reduced && ctx.reduced());
    root.classList.toggle('ml6-calm', reduce);
    startRound();
  };
  if (mq && mq.addEventListener) mq.addEventListener('change', onMq);

  function update(s) {
    if (disposed || !s) return;
    state = s;
    title.textContent = s.title || '';
    backText.textContent = s.backLabel || 'Back';
    const hasT = s.tickets != null;
    tickets.hidden = !hasT;
    if (hasT) ticketN.textContent = String(s.tickets);
    msgStatus.textContent = s.status || '';
    msgMessage.textContent = s.message || '';
    msg.hidden = !(s.status || s.message);

    const games = s.games || [];
    const key = games.map((g) => g.id + '|' + g.name).join('\n');
    if (key !== gamesKey) { gamesKey = key; build(games); }
    let okChanged = false;
    games.forEach((g, i) => {
      const c = cells[i];
      if (!c) return;
      c.g = g;
      const ok = g.ok !== false;
      if (c.ok !== ok) okChanged = true;
      c.ok = ok;
      c.b.style.setProperty('--ac', g.accent || '#141414');
      c.n.textContent = g.name;
      c.l.textContent = g.line;
      c.b.classList.toggle('ml6-off', !ok);
      c.b.disabled = !ok;
      c.b.setAttribute('aria-disabled', ok ? 'false' : 'true');
      c.b.setAttribute('aria-label', g.name + '. ' + g.line + (ok ? '' : '. ' + (g.stamp || 'Unavailable')));
      c.stamp.hidden = ok;
      c.stamp.textContent = ok ? '' : g.stamp || 'Unavailable';
      if (!ok) { c.down = false; c.turn = false; endPress(c); }
    });
    if (okChanged) { nextTurn(); }
    cells.forEach(sync);
  }

  function pause() {
    if (paused) return;
    paused = true;
    clearInterval(turnTimer);
    turnTimer = 0;
    for (const c of cells) {
      c.down = false;
      c.press = false; c.hover = false; c.turn = false;
      c.b.classList.remove('ml6-press', 'ml6-hot');
      if (c.view) {
        if (c.playing) { c.playing = false; c.view.set({ playing: false }); }
        c.view.pause();
      }
    }
  }
  function resume() {
    if (disposed) return;
    paused = false;
    reduce = !!(ctx.reduced && ctx.reduced());
    for (const c of cells) {
      c.down = false; c.press = false; c.b.classList.remove('ml6-press');
      if (c.view) c.view.resume();
    }
    startRound();
    scheduleFit();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(turnTimer);
    clearTimeout(viewTimer);
    if (fitFrame) cancelAnimationFrame(fitFrame);
    ro.disconnect();
    root.ownerDocument.removeEventListener('visibilitychange', onVis);
    if (mq && mq.removeEventListener) mq.removeEventListener('change', onMq);
    for (const c of cells) {
      if (c.view) {
        try { c.view.dispose(); } catch (e) { /* gone */ }
        c.view = null;
      }
    }
    cells = [];
  }

  return {
    update, pause, resume, dispose,
    get views() { return cells.filter((c) => c.view).length; },
    get cells() { return cells; },
  };
}
