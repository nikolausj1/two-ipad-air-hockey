// Hoops: the runner's DOM layer on one iPad. Everything here sits over the machine's WebGL canvas
// and under the shell's menu, sheets, toasts and ticket stacks:
//   - the coin mech (attract): a coin to drag (or tap) into a lit slot;
//   - the big 3-2-1 and GO over the playfield;
//   - the calls ("+2", "Swish!", "Rim lit!") as brief pops beside the hoop;
//   - one line of help over the ramp, and the best score in the top-left corner;
//   (the result is the machine's own front: front.js, result.js, CONTRACT.md 38.3).
// The machine itself (LED score and clock, lights, the lit rim) is drawn by view.js.
// See docs/rec-room/CONTRACT-hoops.md section 9.

import { HUD, SCENES } from './theme.js';

const STYLE_ID = 'hoops-hud-styles';

const CSS = `
.hp-layer { position: fixed; inset: 0; z-index: 4; pointer-events: none; overflow: hidden;
  font-family: ${HUD.font}; color: var(--hp-ink, ${HUD.ink}); -webkit-user-select: none; user-select: none; }
.hp-count { position: absolute; left: 50%; top: 46%; transform: translate(-50%, -50%);
  font-family: ${HUD.numFont}; font-weight: 700; font-size: min(34vw, 30vh); line-height: 1;
  color: var(--hp-led, ${HUD.led}); text-shadow: 0 0 18px var(--hp-glow, rgba(255, 50, 20, 0.75)), 0 0 3px #fff2, 0 6px 22px #000c;
  display: none; }
.hp-count.go { color: var(--hp-hot, ${HUD.hot}); text-shadow: 0 0 22px rgba(255, 178, 46, 0.8), 0 6px 22px #000c; }
.hp-count.pop { animation: hp-pop 0.9s ease-out both; }
@keyframes hp-pop { 0% { transform: translate(-50%, -50%) scale(1.35); opacity: 0; }
  12% { opacity: 1; } 70% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
  100% { transform: translate(-50%, -50%) scale(0.92); opacity: 0; } }
.hp-call { position: absolute; transform: translate(-50%, -50%); white-space: nowrap;
  font-family: ${HUD.numFont}; font-weight: 700; font-size: 30px; letter-spacing: 0.02em;
  color: var(--hp-ink, ${HUD.ink}); text-shadow: 0 0 8px #000, 0 2px 4px #000; animation: hp-rise 1s ease-out both; }
.hp-call.pts { color: #ffe9a8; font-size: 36px; }
.hp-call.hot { color: var(--hp-hot, ${HUD.hot}); }
.hp-call.lit { color: #ff8a3a; }
.hp-call.big { font-size: 42px; color: var(--hp-hot, ${HUD.hot}); }
@keyframes hp-rise { 0% { opacity: 0; margin-top: 10px; } 15% { opacity: 1; margin-top: 0; }
  70% { opacity: 1; } 100% { opacity: 0; margin-top: -26px; } }
.hp-help { position: absolute; left: 50%; transform: translate(-50%, -50%); max-width: min(86vw, 420px);
  box-sizing: border-box; padding: 9px 16px; border-radius: 12px; background: var(--hp-panel, ${HUD.panel});
  border: 1px solid var(--hp-panelEdge, ${HUD.panelEdge}); color: var(--hp-ink, ${HUD.ink}); font-size: 19px; line-height: 1.25; text-align: center;
  display: none; }
.hp-call.turned { transform: translate(-50%, -50%) rotate(180deg); animation-name: hp-rise-turned; }
@keyframes hp-rise-turned { 0% { opacity: 0; margin-top: -10px; } 15% { opacity: 1; margin-top: 0; }
  70% { opacity: 1; } 100% { opacity: 0; margin-top: 26px; } }
.hp-wait { position: absolute; transform: translate(-50%, -50%); box-sizing: border-box; max-width: 86%; padding: 10px 18px;
  border-radius: 12px; background: var(--hp-panel, ${HUD.panel}); border: 1px solid var(--hp-panelEdge, ${HUD.panelEdge}); color: var(--hp-chrome, ${HUD.chrome}); font-size: 19px;
  line-height: 1.25; text-align: center; width: max-content; display: none; }
.hp-seam { position: absolute; display: none; pointer-events: none; }
.hp-best { position: absolute; left: calc(var(--safe-l, 0px) + 10px); top: calc(var(--safe-t, 0px) + 10px);
  padding: 5px 10px 4px; border-radius: 8px; background: var(--hp-panel, ${HUD.panel}); border: 1px solid var(--hp-panelEdge, ${HUD.panelEdge});
  font-family: ${HUD.numFont}; font-size: 18px; letter-spacing: 0.08em; color: var(--hp-chrome, ${HUD.chrome}); display: none; }
.hp-best b { color: var(--hp-led, ${HUD.led}); font-weight: 700; margin-left: 6px; }
.hp-coin { position: absolute; transform: translate(-50%, -50%); pointer-events: auto; touch-action: none;
  box-sizing: border-box; width: 300px; padding: 12px 16px 14px; border-radius: 16px;
  background: linear-gradient(180deg, #24202c, #121017); border: 2px solid #4a4458;
  box-shadow: 0 8px 26px #000b, inset 0 1px 0 #fff2; text-align: center; display: none; }
.hp-coin-text { font-size: 22px; font-weight: 600; letter-spacing: 0.03em; margin-bottom: 10px; }
.hp-coin-row { display: flex; align-items: center; justify-content: space-around; height: 84px; }
.hp-coin-disc { width: 66px; height: 66px; border-radius: 50%; cursor: grab; position: relative; z-index: 2;
  background: radial-gradient(circle at 35% 30%, #fbfbf6 0%, #cfd2d6 32%, #8e939a 70%, #5d6168 100%);
  box-shadow: 0 3px 8px #000a, inset 0 0 0 4px #a9adb3, inset 0 0 0 6px #d8dbe0;
  display: flex; align-items: center; justify-content: center; font-family: ${HUD.numFont};
  font-size: 22px; font-weight: 700; color: #4b4f56; text-shadow: 0 1px 0 #fff8; }
.hp-coin-disc.home { transition: transform 0.25s ease-out; }
.hp-coin-disc.in { transition: transform 0.28s ease-in, opacity 0.28s ease-in; opacity: 0; }
.hp-coin-slot { width: 86px; height: 84px; border-radius: 10px; position: relative;
  background: linear-gradient(180deg, #cdd0d6, #8b9098 50%, #5c616a); box-shadow: inset 0 1px 0 #fff8, 0 2px 6px #000a; }
.hp-coin-mouth { position: absolute; left: 50%; top: 12px; width: 10px; height: 40px; margin-left: -5px; border-radius: 5px;
  background: #050406; box-shadow: inset 0 2px 4px #000, 0 0 0 2px #3a3d44; }
.hp-coin-led { position: absolute; left: 6px; right: 6px; bottom: 6px; font-family: ${HUD.numFont}; font-size: 11px;
  letter-spacing: 0.08em; color: var(--hp-led, ${HUD.led}); background: #1a0503; border-radius: 3px; padding: 2px 0;
  text-shadow: 0 0 6px var(--hp-glow, rgba(255, 42, 18, 0.9)); animation: hp-blink 1.1s steps(2, start) infinite; }
.hp-coin.hot .hp-coin-slot { box-shadow: inset 0 1px 0 #fff8, 0 0 0 3px var(--hp-hot, ${HUD.hot}), 0 2px 6px #000a; }
@keyframes hp-blink { to { visibility: hidden; } }
@media (prefers-reduced-motion: reduce) {
  .hp-count.pop, .hp-call { animation-duration: 0.01s; }
  .hp-coin-led { animation: none; }
}
`;

/**
 * @param {{ onCoin: () => void, reducedMotion?: boolean }} o
 */
export function createHoopsHud({ onCoin, reducedMotion = false }) {
  let style = document.getElementById(STYLE_ID);
  let ownStyle = false;
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.append(style);
    ownStyle = true;
  }
  const timers = new Set();
  const later = (fn, ms) => {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  };

  const layer = document.createElement('div');
  layer.className = 'hp-layer';
  const count = document.createElement('div');
  count.className = 'hp-count';
  count.setAttribute('aria-live', 'assertive');
  const help = document.createElement('div');
  help.className = 'hp-help';
  help.setAttribute('aria-live', 'polite');
  const best = document.createElement('div');
  best.className = 'hp-best';
  const calls = document.createElement('div');
  const waitEl = document.createElement('div');
  waitEl.className = 'hp-wait';
  waitEl.setAttribute('aria-live', 'polite');
  const seam = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  seam.setAttribute('class', 'hp-seam');
  seam.innerHTML =
    '<g fill="none" stroke-linecap="butt"><g stroke="rgba(20,16,10,0.85)" stroke-width="8"><circle cx="0" cy="0" r="1"/><path d="M-1.3-1.3L1.3 1.3M1.3-1.3L-1.3 1.3"/></g>' +
    '<g stroke="#fff6dc" stroke-width="3.5"><circle cx="0" cy="0" r="1"/><path d="M-1.3-1.3L1.3 1.3M1.3-1.3L-1.3 1.3"/></g></g>';
  layer.append(calls, count, help, best, waitEl, seam);

  /** The scene's colours (CSS variables on the layer; the defaults in the stylesheet are Classic's). */
  function setLook(i) {
    const sc = SCENES[i] || SCENES[0];
    const h = sc.hud;
    layer.style.setProperty('--hp-ink', h.ink);
    layer.style.setProperty('--hp-led', h.led);
    layer.style.setProperty('--hp-hot', h.hot);
    layer.style.setProperty('--hp-panel', h.panel);
    layer.style.setProperty('--hp-panelEdge', h.panelEdge);
    layer.style.setProperty('--hp-chrome', h.chrome);
    layer.style.setProperty('--hp-glow', h.glow);
  }

  // --- the coin mech ---
  const coin = document.createElement('div');
  coin.className = 'hp-coin';
  coin.setAttribute('role', 'group');
  coin.setAttribute('aria-label', 'Coin slot');
  const coinText = document.createElement('div');
  coinText.className = 'hp-coin-text';
  coinText.textContent = 'Drop a coin';
  const row = document.createElement('div');
  row.className = 'hp-coin-row';
  const disc = document.createElement('div');
  disc.className = 'hp-coin-disc home';
  disc.textContent = '25';
  disc.setAttribute('role', 'button');
  disc.setAttribute('aria-label', 'Drop the coin in the slot');
  disc.tabIndex = 0;
  const slot = document.createElement('div');
  slot.className = 'hp-coin-slot';
  const mouth = document.createElement('div');
  mouth.className = 'hp-coin-mouth';
  const led = document.createElement('div');
  led.className = 'hp-coin-led';
  led.textContent = 'INSERT COIN';
  slot.append(mouth, led);
  row.append(disc, slot);
  coin.append(coinText, row);
  layer.append(coin);
  document.body.append(layer);

  // Two iPads: the part of the screen this player's HUD lives in (CSS px). One iPad never sets it.
  let area = null; // { x, w } or null (the whole width)
  let coinPos = { x: 0, y: 0 };
  let waitText = '';
  let waitY = null; // where the line sits when the coin button does not show
  function placeArea() {
    const cx = area ? area.x + area.w / 2 : null;
    count.style.left = cx == null ? '' : `${Math.round(cx)}px`;
    help.style.left = cx == null ? '' : `${Math.round(cx)}px`;
    help.style.maxWidth = area ? `${Math.round(Math.min(420, area.w * 0.92))}px` : '';
    count.style.fontSize = area ? `min(${Math.round(area.w * 0.7)}px, 30vh)` : '';
  }
  function placeWait() {
    waitEl.textContent = waitText;
    waitEl.style.display = waitText ? 'block' : 'none';
    if (!waitText) return;
    waitEl.style.left = `${Math.round(coinPos.x)}px`;
    waitEl.style.top = `${Math.round(coinOn ? coinPos.y - 150 : Number.isFinite(waitY) ? waitY : coinPos.y)}px`;
    if (area) waitEl.style.maxWidth = `${Math.round(area.w * 0.86)}px`;
  }

  let drag = null; // { id, x0, y0, dx, dy, moved }
  let coinBusy = false;
  let coinOn = false;

  function setDisc(dx, dy, scale = 1) {
    disc.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
  }
  /** Over the slot's mouth (with some slack)? */
  function overSlot() {
    const a = disc.getBoundingClientRect();
    const b = slot.getBoundingClientRect();
    const cx = a.left + a.width / 2;
    const cy = a.top + a.height / 2;
    return cx > b.left - 24 && cx < b.right + 24 && cy > b.top - 30 && cy < b.bottom + 20;
  }
  /** The coin goes in: it slides to the mouth and drops through. */
  function insert() {
    if (coinBusy || !coinOn) return;
    coinBusy = true;
    const a = disc.getBoundingClientRect();
    const m = mouth.getBoundingClientRect();
    const cur = drag ? { dx: drag.dx, dy: drag.dy } : { dx: 0, dy: 0 };
    drag = null;
    const tx = cur.dx + (m.left + m.width / 2 - (a.left + a.width / 2));
    const ty = cur.dy + (m.top + m.height / 2 - (a.top + a.height / 2));
    disc.classList.remove('home');
    disc.classList.add('in');
    setDisc(tx, ty, 0.35);
    later(() => {
      coinBusy = false;
      if (onCoin) onCoin();
    }, reducedMotion ? 0 : 280);
  }
  disc.addEventListener('pointerdown', (e) => {
    if (!coinOn || coinBusy || drag) return;
    e.preventDefault();
    e.stopPropagation();
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, moved: false };
    disc.classList.remove('home');
    try {
      disc.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic */
    }
  });
  disc.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dx = e.clientX - drag.x0;
    drag.dy = e.clientY - drag.y0;
    if (Math.abs(drag.dx) + Math.abs(drag.dy) > 8) drag.moved = true;
    setDisc(drag.dx, drag.dy, 1.06);
    coin.classList.toggle('hot', overSlot());
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    coin.classList.remove('hot');
    // A tap drops it in too; a drag counts only over the slot.
    if (!drag.moved || overSlot()) return insert();
    drag = null;
    disc.classList.add('home');
    setDisc(0, 0);
  };
  disc.addEventListener('pointerup', endDrag);
  disc.addEventListener('pointercancel', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    coin.classList.remove('hot');
    disc.classList.add('home');
    setDisc(0, 0);
  });
  disc.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      insert();
    }
  });
  slot.addEventListener('pointerup', (e) => {
    if (drag) return;
    e.preventDefault();
    insert();
  });


  const hud = {
    layer,
    coinEl: coin,
    discEl: disc,
    slotEl: slot,

    /** Show the coin mech centred at screen (x, y), or hide it. */
    showCoin(on, x, y) {
      coinOn = !!on;
      if (Number.isFinite(x) && Number.isFinite(y)) coinPos = { x, y };
      if (waitText) placeWait();
      coin.style.display = on ? 'block' : 'none';
      if (on) {
        coin.style.left = `${Math.round(x)}px`;
        coin.style.top = `${Math.round(y)}px`;
        if (!coinBusy) {
          drag = null;
          disc.classList.remove('in');
          disc.classList.add('home');
          setDisc(0, 0);
        }
      }
    },
    get coinShown() {
      return coinOn;
    },
    insertCoin: insert,

    /** The big countdown: 3, 2, 1, or 'GO'. Empty hides it. */
    countdown(text) {
      if (!text) {
        count.style.display = 'none';
        return;
      }
      count.textContent = String(text);
      count.classList.toggle('go', text === 'GO');
      count.style.display = 'block';
      count.classList.remove('pop');
      void count.offsetWidth; // restart the animation
      count.classList.add('pop');
    },

    /** Two iPads: the part of the screen this player's HUD lives in ({ x, w }, CSS px); null: the whole width. */
    setArea(a) {
      area = a && Number.isFinite(a.x) && Number.isFinite(a.w) ? { x: a.x, w: a.w } : null;
      placeArea();
      placeWait();
    },

    /** Two iPads: a quiet line above the coin button while it shows, else at screen height y (default: where the button sits); '' hides it. */
    wait(text, y) {
      const t = text || '';
      const yy = Number.isFinite(y) ? y : null;
      if (t === waitText && yy === waitY && (t === '' || waitEl.style.display === 'block')) return;
      waitText = t;
      waitY = yy;
      placeWait();
    },
    get waitText() {
      return waitText;
    },

    /** The ring of radius r (CSS px) centred at (x, y) that lines the two iPads up, or null to hide it. */
    seamTarget(x, y, r) {
      if (x == null) {
        seam.style.display = 'none';
        return;
      }
      const s = 1.5 * r;
      seam.style.display = 'block';
      seam.setAttribute('width', String(Math.ceil(2 * s)));
      seam.setAttribute('height', String(Math.ceil(2 * s)));
      seam.setAttribute('viewBox', '-1.5 -1.5 3 3');
      seam.style.left = `${Math.round(x - s)}px`;
      seam.style.top = `${Math.round(y - s)}px`;
      for (const g of seam.querySelectorAll('g g')) g.setAttribute('stroke-width', g.getAttribute('stroke') === '#fff6dc' ? String(3.5 / r) : String(8 / r));
    },

    /** A brief pop at screen (x, y). kind: 'pts' | 'hot' | 'lit' | 'big' | ''. `turned`: half a turn round, for the other player. */
    call(text, x, y, kind = '', turned = false) {
      const el = document.createElement('div');
      el.className = `hp-call${kind ? ' ' + kind : ''}${turned ? ' turned' : ''}`;
      el.textContent = text;
      el.style.left = `${Math.round(x)}px`;
      el.style.top = `${Math.round(y)}px`;
      calls.append(el);
      while (calls.childElementCount > 6) calls.firstElementChild.remove();
      later(() => el.remove(), reducedMotion ? 600 : 1050);
    },

    /** One line of help at screen height y; '' hides it. */
    help(text, y) {
      help.textContent = text || '';
      help.style.display = text ? 'block' : 'none';
      if (text && Number.isFinite(y)) help.style.top = `${Math.round(y)}px`;
    },
    get helpText() {
      return help.style.display === 'none' ? '' : help.textContent;
    },

    /** The best score on this iPad in the corner, or null to hide it. */
    best(n) {
      if (n == null) {
        best.style.display = 'none';
        return;
      }
      best.innerHTML = '';
      best.append('BEST');
      const b = document.createElement('b');
      b.textContent = String(n);
      best.append(b);
      best.style.display = 'block';
    },

    /** The scene's colours (tuning.js LOOKS index). */
    setLook,

    dispose() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      layer.remove();
      if (ownStyle) style.remove();
    },
  };
  return hud;
}
