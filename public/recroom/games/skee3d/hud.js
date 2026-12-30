// Skee Ball in 3D: the runner's DOM layer. It sits over the machine's WebGL canvas and under the
// shell's menu, sheets and the ticket stacks, in the house style (brass and cream over dark glass,
// the fonts the app already uses; see games/hoops/hud.js):
//   - a small plate in the top-left corner: the score and the balls left (the hood shows both too, but
//     the stand view on a phone makes the hood small), and the run ("2 in a row") under it;
//   - the view button (44 px, a camera lens drawn in SVG, named for VoiceOver with the view in use);
//   - the ring's value popping where the ball dropped, notices ("Short. Roll it again."), the HOT HAND
//     call-out, the REPLAY tag, and a red foul line shown while the finger is over it.
// Nothing here covers the hand ball or the board in the stand view: the plate and the button sit in
// the corners, notices on the lane between the hand and the board, pops on the ring that just dropped.
// The score and the notices are aria-live. No sounds, no game logic: play.js tells it what to show.

const STYLE_ID = 'sk3-hud-styles';
const FONT = "'Avenir Next Condensed', 'Arial Narrow', 'Helvetica Neue', system-ui, sans-serif";
const NUM = "'DIN Condensed', 'Avenir Next Condensed', 'Arial Narrow', monospace";
const BRASS = '#c9a04e';
const BRASS_LIGHT = '#f0d9a0';
const CREAM = '#f4efe6';

const CSS = `
.sk-layer { position: fixed; inset: 0; z-index: 4; pointer-events: none; overflow: hidden; font-family: ${FONT};
  color: ${CREAM}; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.sk-plate { position: absolute; left: calc(var(--safe-l, 0px) + 8px); top: calc(var(--safe-t, 0px) + 8px);
  box-sizing: border-box; width: 58px; padding: 5px 0 7px; border-radius: 10px; background: rgba(12, 9, 7, 0.78); text-align: center;
  border: 1px solid rgba(201, 160, 78, 0.55); box-shadow: 0 2px 8px #0009; display: none; }
.sk-score-row { display: flex; flex-direction: column; align-items: center; gap: 1px; }
.sk-lab { font-size: 10px; letter-spacing: 0.14em; color: ${BRASS}; text-transform: uppercase; }
.sk-score { font-family: ${NUM}; font-weight: 700; font-size: 28px; line-height: 1; color: #ff8fc4;
  text-shadow: 0 0 10px rgba(255, 46, 154, 0.55); font-variant-numeric: tabular-nums; }
.sk-score.bump { animation: sk-bump 0.32s ease-out; }
@keyframes sk-bump { 0% { transform: scale(1.28); } 100% { transform: scale(1); } }
.sk-pips { display: grid; grid-template-columns: repeat(3, 8px); gap: 4px; justify-content: center; margin-top: 6px; }
.sk-pip { width: 8px; height: 8px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #e9bd78, #9a642a 70%, #5a3414);
  box-shadow: 0 1px 1px #000a; transition: opacity 0.25s, transform 0.25s; }
.sk-pip.gone { opacity: 0.18; transform: scale(0.7); box-shadow: none; }
.sk-run { margin-top: 5px; padding: 0 3px; font-size: 12px; line-height: 1.1; letter-spacing: 0.06em; color: ${BRASS_LIGHT}; text-transform: uppercase; display: none; }
.sk-run.hot { color: #ffb22e; text-shadow: 0 0 8px rgba(255, 150, 20, 0.7); }
.sk-view { position: absolute; left: calc(var(--safe-l, 0px) + 8px); bottom: calc(var(--safe-b, 0px) + 10px);
  width: 44px; height: 44px; padding: 0; border-radius: 50%; border: 1px solid ${BRASS}; pointer-events: auto;
  background: radial-gradient(circle at 35% 30%, #7a4a2b, #3a2012); color: ${BRASS_LIGHT}; display: none;
  align-items: center; justify-content: center; touch-action: manipulation; -webkit-tap-highlight-color: transparent;
  box-shadow: inset 0 1px 0 rgba(255, 220, 160, 0.3), 0 2px 6px rgba(0, 0, 0, 0.55); cursor: pointer; }
.sk-view:active { transform: translateY(1px); background: #2b1810; }
.sk-view:focus-visible { outline: 3px solid #ffd06a; outline-offset: 3px; }
.sk-view:disabled { opacity: 0.4; }
.sk-view svg { width: 26px; height: 26px; display: block; }
.sk-view-tag { position: absolute; left: calc(var(--safe-l, 0px) + 56px); bottom: calc(var(--safe-b, 0px) + 22px);
  font-size: 12px; letter-spacing: 0.14em; color: ${BRASS_LIGHT}; text-transform: uppercase; text-shadow: 0 1px 3px #000, 0 0 6px #000;
  opacity: 0; transition: opacity 0.4s; display: none; }
.sk-view-tag.on { opacity: 1; }
.sk-notice { position: absolute; left: 50%; transform: translate(-50%, -50%); max-width: min(86vw, 380px); box-sizing: border-box;
  padding: 7px 14px; border-radius: 999px; background: rgba(12, 9, 7, 0.82); border: 1px solid rgba(201, 160, 78, 0.5);
  font-size: 18px; line-height: 1.2; text-align: center; color: ${CREAM}; display: none; }
.sk-notice.warn { border-color: #d8261c; color: #ffd9d4; }
.sk-notice.show { animation: sk-fade 2.2s ease-out both; }
@keyframes sk-fade { 0% { opacity: 0; } 8% { opacity: 1; } 78% { opacity: 1; } 100% { opacity: 0; } }
.sk-pops { position: absolute; inset: 0; }
.sk-pop { position: absolute; transform: translate(-50%, -50%); white-space: nowrap; font-family: ${NUM}; font-weight: 700;
  font-size: 34px; letter-spacing: 0.02em; color: #ffe9a8; text-shadow: 0 0 10px #000, 0 2px 4px #000;
  animation: sk-rise 1.1s ease-out both; }
.sk-pop.big { font-size: 46px; color: #ffb22e; }
.sk-pop.small { font-size: 24px; color: ${CREAM}; }
@keyframes sk-rise { 0% { opacity: 0; margin-top: 8px; } 14% { opacity: 1; margin-top: 0; } 70% { opacity: 1; } 100% { opacity: 0; margin-top: -30px; } }
.sk-hot { position: absolute; transform: translate(-50%, -50%); text-align: center; white-space: nowrap; display: none; }
.sk-hot b { display: block; font-family: ${NUM}; font-weight: 700; font-size: 44px; letter-spacing: 0.06em; color: #ffb22e;
  text-shadow: 0 0 16px rgba(255, 120, 20, 0.85), 0 3px 10px #000; }
.sk-hot span { display: block; margin-top: 2px; font-size: 20px; color: ${CREAM}; text-shadow: 0 2px 6px #000; }
.sk-hot.show { animation: sk-hotpop 1.9s ease-out both; }
@keyframes sk-hotpop { 0% { opacity: 0; transform: translate(-50%, -50%) scale(1.5); } 12% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  78% { opacity: 1; } 100% { opacity: 0; transform: translate(-50%, -64%) scale(0.96); } }
.sk-replay { position: absolute; left: 50%; top: calc(var(--safe-t, 0px) + 14px); transform: translateX(-50%); display: none;
  padding: 4px 14px 3px; border-radius: 6px; background: rgba(12, 9, 7, 0.8); border: 1px solid #d8261c;
  font-family: ${NUM}; font-weight: 700; font-size: 22px; letter-spacing: 0.22em; color: #ffd9d4; }
.sk-replay::before { content: ''; display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: #ff3a2a;
  margin-right: 9px; vertical-align: 2px; animation: sk-blink 0.9s steps(2, start) infinite; }
.sk-replay-skip { position: absolute; left: 50%; bottom: calc(var(--safe-b, 0px) + 22px); transform: translateX(-50%); display: none;
  font-size: 15px; letter-spacing: 0.1em; color: ${CREAM}; opacity: 0.8; text-shadow: 0 1px 4px #000; text-transform: uppercase; }
@keyframes sk-blink { to { visibility: hidden; } }
.sk-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.sk-foul { stroke: #ff3a2a; stroke-width: 4; stroke-linecap: round; opacity: 0; filter: drop-shadow(0 0 5px #ff3a2a); }
.sk-foul.on { opacity: 0.95; animation: sk-blink 0.5s steps(2, start) infinite; }
.sk-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0);
  clip-path: inset(50%); white-space: nowrap; border: 0; }
/* the Cosmic scene: dark glass and neon (CONTRACT-scenes section 9.3) */
.sk-cosmic .sk-plate { background: rgba(7, 5, 26, 0.72); border-color: rgba(64, 236, 255, 0.55); box-shadow: 0 0 12px rgba(64, 236, 255, 0.22); }
.sk-cosmic .sk-lab { color: #ff9ee6; }
.sk-cosmic .sk-score { color: #40ecff; text-shadow: 0 0 10px rgba(64, 236, 255, 0.7); }
.sk-cosmic .sk-pip { background: radial-gradient(circle at 35% 30%, #ffffff, #9fb4ff 55%, #3a3f7a); }
.sk-cosmic .sk-pip:last-child { background: radial-gradient(circle at 45% 42%, #fffbe6, #ffb02e 55%, #d84a08); box-shadow: 0 0 6px #ff9a30; }
.sk-cosmic .sk-pip:last-child.gone { box-shadow: none; }
.sk-cosmic .sk-run { color: #d9c8ff; }
.sk-cosmic .sk-view { border-color: rgba(64, 236, 255, 0.75); color: #aef6ff; background: radial-gradient(circle at 35% 30%, #232058, #080618);
  box-shadow: inset 0 1px 0 rgba(160, 220, 255, 0.35), 0 0 10px rgba(64, 236, 255, 0.3); }
.sk-cosmic .sk-view-tag { color: #aef6ff; }
.sk-cosmic .sk-notice { background: rgba(7, 5, 26, 0.84); border-color: rgba(64, 236, 255, 0.6); color: #eafaff; }
.sk-cosmic .sk-notice.warn { border-color: #ff3eb0; color: #ffd6f2; }
.sk-cosmic .sk-pop { color: #e6fbff; text-shadow: 0 0 10px #40ecff, 0 0 22px rgba(64, 236, 255, 0.6), 0 2px 4px #000; }
.sk-cosmic .sk-pop.big { color: #fff; text-shadow: 0 0 10px #ff3ece, 0 0 26px #ff3ece, 0 2px 4px #000; }
.sk-cosmic .sk-pop.small { color: #e2ff60; text-shadow: 0 0 8px rgba(226, 255, 96, 0.6), 0 2px 4px #000; }
@media (prefers-reduced-motion: reduce) {
  .sk-pop, .sk-hot.show, .sk-notice.show, .sk-score.bump { animation-duration: 0.01s; animation-delay: 0s; }
  .sk-foul.on, .sk-replay::before { animation: none; }
}
`;

const SVG_NS = 'http://www.w3.org/2000/svg';
// A lens: an outer ring, the glass, a glint. One glyph for the three views; the label says which.
const LENS = `<svg viewBox="0 0 26 26" aria-hidden="true" focusable="false"><circle cx="13" cy="13" r="10" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="13" cy="13" r="5.2" fill="currentColor" opacity="0.9"/><circle cx="11" cy="11" r="1.6" fill="#2b1810"/><path d="M13 1.5v3M13 21.5v3M1.5 13h3M21.5 13h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;

export const VIEW_NAMES = { classic: 'The machine', stand: 'Standing', top: 'From above', ball: 'Ball camera' };

/**
 * @param {{ onView: () => void, reducedMotion?: boolean, balls?: number }} o
 */
export function createSkeeHud({ onView, reducedMotion = false, balls = 9 }) {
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
  layer.className = 'sk-layer';

  // the plate
  const plate = document.createElement('div');
  plate.className = 'sk-plate';
  const row = document.createElement('div');
  row.className = 'sk-score-row';
  const lab = document.createElement('span');
  lab.className = 'sk-lab';
  lab.textContent = 'Score';
  const score = document.createElement('span');
  score.className = 'sk-score';
  score.textContent = '0';
  row.append(lab, score);
  const pips = document.createElement('div');
  pips.className = 'sk-pips';
  pips.setAttribute('role', 'img');
  const pipEls = [];
  for (let i = 0; i < balls; i++) {
    const p = document.createElement('i');
    p.className = 'sk-pip';
    pips.append(p);
    pipEls.push(p);
  }
  const run = document.createElement('div');
  run.className = 'sk-run';
  plate.append(row, pips, run);

  // the view button
  const viewBtn = document.createElement('button');
  viewBtn.type = 'button';
  viewBtn.className = 'sk-view';
  viewBtn.innerHTML = LENS;
  viewBtn.addEventListener('click', () => onView && onView());
  const viewTag = document.createElement('div');
  viewTag.className = 'sk-view-tag';

  // pops, notice, hot hand, replay, foul line
  const pops = document.createElement('div');
  pops.className = 'sk-pops';
  const notice = document.createElement('div');
  notice.className = 'sk-notice';
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-live', 'polite');
  const hot = document.createElement('div');
  hot.className = 'sk-hot';
  const hotB = document.createElement('b');
  const hotS = document.createElement('span');
  hot.append(hotB, hotS);
  const replay = document.createElement('div');
  replay.className = 'sk-replay';
  replay.textContent = 'REPLAY';
  replay.setAttribute('aria-hidden', 'true');
  const skip = document.createElement('div');
  skip.className = 'sk-replay-skip';
  skip.textContent = 'Tap to skip';
  skip.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'sk-svg');
  svg.setAttribute('aria-hidden', 'true');
  const foul = document.createElementNS(SVG_NS, 'line');
  foul.setAttribute('class', 'sk-foul');
  svg.append(foul);
  const live = document.createElement('p');
  live.className = 'sk-sr';
  live.setAttribute('aria-live', 'polite');
  layer.append(svg, pops, plate, viewBtn, viewTag, notice, hot, replay, skip, live);
  document.body.append(layer);

  let lastScore = 0;
  let noticeTimer = 0;
  let hotTimer = 0;
  let tagTimer = 0;
  let viewKind = 'stand';

  function restart(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth; // restart the animation
    el.classList.add(cls);
  }

  const hud = {
    layer,
    viewBtn,
    plate,
    scoreEl: score,
    noticeEl: notice,

    /** The scene's colours: 0 Classic, 1 Cosmic (theme.js LOOKS). */
    setLook(i) {
      layer.classList.toggle('sk-cosmic', i === 1);
    },
    showPlate(on) {
      plate.style.display = on ? 'block' : 'none';
    },
    showView(on) {
      viewBtn.style.display = on ? 'flex' : 'none';
    },
    enableView(on) {
      viewBtn.disabled = !on;
    },
    /**
     * Where the view button sits (CSS px from the edges: any of left, right, top, bottom), and its name by it. The
     * two-iPad runner moves it so it covers neither the classic's controls nor the marquee; null puts it back.
     */
    placeView(pos) {
      const side = { left: 's-l', right: 's-r', top: 's-t', bottom: 's-b' };
      for (const k of ['left', 'right', 'top', 'bottom']) {
        const v = pos && pos[k] != null ? `calc(var(--safe-${side[k].slice(2)}, 0px) + ${pos[k]}px)` : pos ? 'auto' : '';
        viewBtn.style[k] = v;
        viewTag.style[k] = pos && pos[k] != null ? `calc(var(--safe-${side[k].slice(2)}, 0px) + ${k === 'left' || k === 'right' ? pos[k] + 48 : pos[k] + 12}px)` : pos ? 'auto' : '';
      }
    },

    /** The score on the plate (counting up as the hood's does). The screen reader hears `announce`. */
    setScore(n) {
      if (n === lastScore && score.textContent === String(n)) return;
      if (n > lastScore) restart(score, 'bump');
      lastScore = n;
      score.textContent = String(n);
    },
    get score() {
      return lastScore;
    },

    /** Balls left (in the hand, the return and the rack): the pips go dark from the right. */
    setBalls(left) {
      for (let i = 0; i < pipEls.length; i++) pipEls[i].classList.toggle('gone', i >= left);
      pips.setAttribute('aria-label', `${left} ${left === 1 ? 'ball' : 'balls'} left`);
    },

    /** "2 in a row" for a run of 2 or more; 3 or more is a hot hand. 0 hides it. */
    setRun(n) {
      if (n < 2) {
        run.style.display = 'none';
        return;
      }
      run.textContent = n >= 3 ? `Hot hand ${n} in a row` : `${n} in a row`;
      run.classList.toggle('hot', n >= 3);
      run.style.display = 'block';
    },

    /** The view in use: 'stand' | 'top' | 'ball'. Names the button for VoiceOver, shows the name for a moment. */
    setView(kind) {
      viewKind = kind;
      const name = VIEW_NAMES[kind] || kind;
      viewBtn.setAttribute('aria-label', `View: ${name}. Change view.`);
      viewBtn.title = `View: ${name}`;
      viewTag.textContent = name;
      viewTag.style.display = 'block';
      viewTag.classList.add('on');
      clearTimeout(tagTimer);
      timers.delete(tagTimer);
      tagTimer = later(() => viewTag.classList.remove('on'), 1800);
    },
    get view() {
      return viewKind;
    },

    /** A value popping at screen (x, y). kind: '' | 'big' | 'small'. */
    pop(text, x, y, kind = '') {
      const el = document.createElement('div');
      el.className = `sk-pop${kind ? ' ' + kind : ''}`;
      el.textContent = text;
      el.style.left = `${Math.round(x)}px`;
      el.style.top = `${Math.round(y)}px`;
      pops.append(el);
      while (pops.childElementCount > 5) pops.firstElementChild.remove();
      later(() => el.remove(), reducedMotion ? 700 : 1200);
    },

    /** One short line at screen height y; warn: a foul or a mistake. */
    notice(text, y, warn = false) {
      if (!text) {
        notice.style.display = 'none';
        notice.classList.remove('show');
        return;
      }
      notice.textContent = text;
      if (Number.isFinite(y)) notice.style.top = `${Math.round(y)}px`;
      notice.classList.toggle('warn', !!warn);
      notice.style.display = 'block';
      restart(notice, 'show');
      clearTimeout(noticeTimer);
      timers.delete(noticeTimer);
      noticeTimer = later(() => {
        notice.style.display = 'none';
        notice.classList.remove('show');
      }, reducedMotion ? 1600 : 2200);
    },

    /** The HOT HAND call-out at screen (x, y), with a line under it ("+3 tickets"). */
    hot(title, sub, x, y) {
      hotB.textContent = title;
      hotS.textContent = sub || '';
      hot.style.left = `${Math.round(x)}px`;
      hot.style.top = `${Math.round(y)}px`;
      hot.style.display = 'block';
      restart(hot, 'show');
      clearTimeout(hotTimer);
      timers.delete(hotTimer);
      hotTimer = later(() => {
        hot.style.display = 'none';
        hot.classList.remove('show');
      }, reducedMotion ? 1500 : 1950);
    },

    /** The REPLAY tag (and "Tap to skip"). */
    replay(on) {
      replay.style.display = on ? 'block' : 'none';
      skip.style.display = on ? 'block' : 'none';
    },

    /** The foul line, red, between two screen points (CSS px); `on` shows it. */
    foul(on, x0, y0, x1, y1) {
      if (Number.isFinite(x0)) {
        foul.setAttribute('x1', x0.toFixed(1));
        foul.setAttribute('y1', y0.toFixed(1));
        foul.setAttribute('x2', x1.toFixed(1));
        foul.setAttribute('y2', y1.toFixed(1));
      }
      foul.classList.toggle('on', !!on);
    },

    /** For a screen reader: said politely, once. */
    announce(text) {
      live.textContent = '';
      later(() => {
        live.textContent = text || '';
      }, 30);
    },

    /** Hides everything that is a call (a result is up, or a new game starts). */
    clear() {
      hud.notice('');
      hot.style.display = 'none';
      hot.classList.remove('show');
      pops.textContent = '';
      hud.replay(false);
      hud.foul(false);
      hud.setRun(0);
    },

    dispose() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      layer.remove();
      if (ownStyle) style.remove();
    },
  };
  hud.setBalls(balls);
  hud.setView('stand');
  viewTag.classList.remove('on');
  return hud;
}
