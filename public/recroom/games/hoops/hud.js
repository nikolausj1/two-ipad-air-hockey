// Hoops: the runner's DOM layer on one iPad. Everything here sits over the machine's WebGL canvas
// and under the shell's menu, sheets, toasts and ticket stacks:
//   - the coin mech (attract): a coin to drag (or tap) into a lit slot;
//   - the big 3-2-1 and GO over the playfield;
//   - the calls ("+2", "Swish!", "Rim lit!") as brief pops beside the hoop;
//   - one line of help over the ramp, and the best score in the top-left corner;
//   - the result card, with the dispenser slot the ticket paper feeds from (CONTRACT.md 36.3).
// The machine itself (LED score and clock, lights, the lit rim) is drawn by view.js.
// See docs/rec-room/CONTRACT-hoops.md section 9.

import { HUD } from './theme.js';

const STYLE_ID = 'hoops-hud-styles';
const HOLE_W = 68; // the card's dispenser bezel; the opening is 6 px less (CONTRACT 36.4)

const CSS = `
.hp-layer { position: fixed; inset: 0; z-index: 4; pointer-events: none; overflow: hidden;
  font-family: ${HUD.font}; color: ${HUD.ink}; -webkit-user-select: none; user-select: none; }
.hp-count { position: absolute; left: 50%; top: 46%; transform: translate(-50%, -50%);
  font-family: ${HUD.numFont}; font-weight: 700; font-size: min(34vw, 30vh); line-height: 1;
  color: ${HUD.led}; text-shadow: 0 0 18px rgba(255, 50, 20, 0.75), 0 0 3px #fff2, 0 6px 22px #000c;
  display: none; }
.hp-count.go { color: ${HUD.hot}; text-shadow: 0 0 22px rgba(255, 178, 46, 0.8), 0 6px 22px #000c; }
.hp-count.pop { animation: hp-pop 0.9s ease-out both; }
@keyframes hp-pop { 0% { transform: translate(-50%, -50%) scale(1.35); opacity: 0; }
  12% { opacity: 1; } 70% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
  100% { transform: translate(-50%, -50%) scale(0.92); opacity: 0; } }
.hp-call { position: absolute; transform: translate(-50%, -50%); white-space: nowrap;
  font-family: ${HUD.numFont}; font-weight: 700; font-size: 30px; letter-spacing: 0.02em;
  color: ${HUD.ink}; text-shadow: 0 0 8px #000, 0 2px 4px #000; animation: hp-rise 1s ease-out both; }
.hp-call.pts { color: #ffe9a8; font-size: 36px; }
.hp-call.hot { color: ${HUD.hot}; }
.hp-call.lit { color: #ff8a3a; }
.hp-call.big { font-size: 42px; color: ${HUD.hot}; }
@keyframes hp-rise { 0% { opacity: 0; margin-top: 10px; } 15% { opacity: 1; margin-top: 0; }
  70% { opacity: 1; } 100% { opacity: 0; margin-top: -26px; } }
.hp-help { position: absolute; left: 50%; transform: translate(-50%, -50%); max-width: min(86vw, 420px);
  box-sizing: border-box; padding: 9px 16px; border-radius: 12px; background: ${HUD.panel};
  border: 1px solid ${HUD.panelEdge}; color: ${HUD.ink}; font-size: 19px; line-height: 1.25; text-align: center;
  display: none; }
.hp-best { position: absolute; left: calc(var(--safe-l, 0px) + 10px); top: calc(var(--safe-t, 0px) + 10px);
  padding: 5px 10px 4px; border-radius: 8px; background: ${HUD.panel}; border: 1px solid ${HUD.panelEdge};
  font-family: ${HUD.numFont}; font-size: 18px; letter-spacing: 0.08em; color: ${HUD.chrome}; display: none; }
.hp-best b { color: ${HUD.led}; font-weight: 700; margin-left: 6px; }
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
  letter-spacing: 0.08em; color: ${HUD.led}; background: #1a0503; border-radius: 3px; padding: 2px 0;
  text-shadow: 0 0 6px rgba(255, 42, 18, 0.9); animation: hp-blink 1.1s steps(2, start) infinite; }
.hp-coin.hot .hp-coin-slot { box-shadow: inset 0 1px 0 #fff8, 0 0 0 3px ${HUD.hot}, 0 2px 6px #000a; }
@keyframes hp-blink { to { visibility: hidden; } }
.hp-tix-layer { position: fixed; inset: 0; z-index: 22; pointer-events: none; }
.hp-stats { margin: 0; font-size: 17px; text-align: center; color: #e6dcc4; line-height: 1.35; }
.hp-newbest { margin: 0; text-align: center; font-family: ${HUD.numFont}; font-size: 24px; letter-spacing: 0.06em;
  color: ${HUD.hot}; text-shadow: 0 0 10px rgba(255, 178, 46, 0.55); }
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
  layer.append(calls, count, help, best);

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

  // --- the result card (bowling's card, with one dispenser slot) ---
  let card = null;

  const hud = {
    layer,
    coinEl: coin,
    discEl: disc,
    slotEl: slot,

    /** Show the coin mech centred at screen (x, y), or hide it. */
    showCoin(on, x, y) {
      coinOn = !!on;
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

    /** A brief pop at screen (x, y). kind: 'pts' | 'hot' | 'lit' | 'big' | ''. */
    call(text, x, y, kind = '') {
      const el = document.createElement('div');
      el.className = `hp-call${kind ? ' ' + kind : ''}`;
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

    /**
     * The result card. `strip` is the booth's strip (or null): its label and receipt go on the
     * card and its paper feeds from the slot on the card's bottom edge.
     */
    makeCard({ strip, title, onAgain, onLeave }) {
      const over = document.createElement('div');
      over.className = 'overlay hidden';
      over.setAttribute('role', 'dialog');
      over.setAttribute('aria-modal', 'true');
      over.setAttribute('aria-label', 'Game over');
      const c = document.createElement('div');
      c.className = 'card';
      const h = document.createElement('h2');
      h.className = 'card-title';
      h.textContent = title;
      const score = document.createElement('p');
      score.className = 'card-text';
      score.style.cssText = `font-size:54px;line-height:1;margin:2px 0 0;font-family:${HUD.numFont};font-weight:700;color:${HUD.led};text-shadow:0 0 12px rgba(255,42,18,0.55);font-variant-numeric:tabular-nums lining-nums;`;
      const newBest = document.createElement('p');
      newBest.className = 'hp-newbest';
      const stats = document.createElement('p');
      stats.className = 'hp-stats';
      const note = document.createElement('p');
      note.className = 'note';
      const tix = document.createElement('div');
      tix.style.cssText = 'width:100%;text-align:center;';
      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'btn primary';
      again.textContent = 'Play again';
      again.addEventListener('click', () => onAgain && onAgain());
      const leave = document.createElement('button');
      leave.type = 'button';
      leave.className = 'btn';
      leave.textContent = 'Change game';
      leave.addEventListener('click', () => onLeave && onLeave());
      const tixLayer = document.createElement('div');
      tixLayer.className = 'hp-tix-layer';
      let hole = null;
      const paper = !!(strip && typeof strip.layout === 'function');
      if (strip) {
        strip.label.style.cssText += ';margin:2px 0 0;';
        strip.receipt.style.cssText += ';margin:2px 0 0;font-size:12px;color:#cfc3a6;';
        tix.append(strip.label, strip.receipt);
        hole = document.createElement('div');
        hole.style.cssText =
          `position:absolute;left:50%;bottom:-8px;width:${HOLE_W}px;height:14px;margin-left:${-HOLE_W / 2}px;` +
          'box-sizing:border-box;padding:3px;border-radius:5px;pointer-events:none;' +
          'background:linear-gradient(180deg,#e2dccb,#8f8873 48%,#4b4639);' +
          'box-shadow:0 2px 4px rgba(0,0,0,0.6),inset 0 1px 0 rgba(255,255,255,0.55),inset 0 -1px 0 rgba(0,0,0,0.5);';
        const dark = document.createElement('div');
        dark.style.cssText = 'width:100%;height:100%;border-radius:2px;background:#050403;box-shadow:inset 0 2px 3px #000;';
        hole.append(dark);
        if (paper) tixLayer.append(strip.el);
        else {
          const mount = document.createElement('div');
          mount.style.cssText = 'position:absolute;left:50%;top:50%;width:0;height:0;';
          mount.append(strip.el);
          hole.append(mount);
        }
        c.append(hole);
      }
      c.append(h, score, newBest, stats, note, tix, again, leave);
      c.style.position = 'relative';
      c.style.overflow = 'visible';
      c.style.maxHeight = 'none';
      if (strip) {
        over.style.alignItems = 'flex-start';
        over.style.paddingTop = '8vh';
      }
      over.append(c);
      document.body.append(over, tixLayer);
      let shown = false;
      let watch = null;

      function layout() {
        if (!shown || !paper || !hole) return;
        const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
        const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
        const dpr = window.devicePixelRatio || 1;
        const r = hole.getBoundingClientRect();
        if (!r.width) return;
        const sx = r.left + r.width / 2;
        const sy = r.top + r.height / 2;
        const x0 = Math.max(0, sx - 190);
        const x1 = Math.min(vw, sx + 190);
        const box = { x: x0, y: Math.max(0, sy - 8), w: x1 - x0, h: vh - Math.max(0, sy - 8) };
        strip.layout({ vw, vh, dpr, slot: { x: sx, y: sy, w: r.width - 6 }, floorPx: vh, floor: 'edge', box, flipped: false, faceShadow: 0.5 });
      }
      if (paper && typeof ResizeObserver === 'function') {
        watch = new ResizeObserver(() => layout());
        watch.observe(over);
        watch.observe(c);
      }
      card = {
        el: over,
        card: c,
        againBtn: again,
        leaveBtn: leave,
        get shown() {
          return shown;
        },
        show({ score: s, newBest: nb, stats: st, note: nt }) {
          score.textContent = String(s);
          newBest.textContent = nb ? 'New best!' : '';
          newBest.style.display = nb ? 'block' : 'none';
          stats.textContent = st || '';
          note.textContent = nt || '';
          note.style.display = nt ? 'block' : 'none';
          shown = true;
          over.classList.remove('hidden');
          layout();
        },
        hide() {
          shown = false;
          over.classList.add('hidden');
        },
        layout,
        dispose() {
          if (watch) watch.disconnect();
          watch = null;
          over.remove();
          tixLayer.remove();
          card = null;
        },
      };
      return card;
    },

    dispose() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      if (card) card.dispose();
      layer.remove();
      if (ownStyle) style.remove();
    },
  };
  return hud;
}
