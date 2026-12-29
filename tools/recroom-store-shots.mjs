// App Store screenshots of Rec Room, taken from the page in headless Chrome at Apple's exact sizes.
//
//   python3 tools/dev-server.py 8090 &
//   node tools/recroom-store-shots.mjs <out folder> [device=ipad|iphone] [only=name,name] [frames=1]
//
// Each shot opens the page as the app words it (`?link=fake`), walks the menus by clicking, plays a
// little with real touches, and saves one PNG (or, with frames=1, every frame of its `at` list, to
// choose from). Sizes: iPad 13-inch 2064 x 2752, iPhone 6.9-inch 1320 x 2868.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const BASE = 'http://localhost:8090/recroom/';

const DEVICES = {
  ipad: { w: 1032, h: 1376, dpr: 2, q: 'ipad', ua: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', safe: { top: 0, bottom: 20 } },
  iphone: { w: 440, h: 956, dpr: 3, q: 'iphone', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', safe: { top: 62, bottom: 34 } },
};

const args = Object.fromEntries(process.argv.slice(3).map((a) => a.split('=')));
const OUT = process.argv[2];
if (!OUT) throw new Error('usage: node tools/recroom-store-shots.mjs <out folder> [device=ipad|iphone] [only=a,b] [frames=1]');
const DEV = DEVICES[args.device || 'ipad'];
const ONLY = args.only ? args.only.split(',') : null;
const FRAMES = args.frames === '1';
const PORT = Number(args.port) || 9333;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A flick: finger down at `from`, across to `to` in `ms`, up. Positions are fractions of the screen.
const flick = (from, to, ms = 140, hold = 0) => ({ flick: { from, to, ms, hold } });
// A slow carry through several points, then let go (or keep holding with `keep`).
const drag = (pts, ms = 600, keep = false) => ({ drag: { pts, ms, keep } });
const wait = (ms) => ({ wait: ms });
const click = (sel) => ({ click: sel });
const js = (code) => ({ js: code });

/** Menus for a one-device game: its card, a scene, a view, any extra clicks, Start. */
function solo(game, { look, style, extra = [], start = true } = {}) {
  const s = [click('#way-single'), wait(700), click('#way-one'), wait(900), click(`#game-picker .game-card[data-game="${game}"]`), wait(900)];
  if (look != null) s.push(click(`#setup-look [data-look="${look}"]`), wait(500));
  if (style != null) s.push(click(`#setup-style [data-style="${style}"]`), wait(500));
  for (const e of extra) s.push(click(e), wait(400));
  if (start) s.push(click('#btn-start'));
  s.push(wait(4500));
  return s;
}

// `at`: milliseconds after the last step at which a frame is saved; the first is the one kept.
const SHOTS = [
  { name: '01-home', steps: [wait(2500)], at: [0] },
  { name: '02-room', steps: [click('#way-single'), wait(700), click('#way-one'), wait(6000)], at: [0] },
  { name: '03-airhockey', steps: [...solo('airhockey'), drag([[0.5, 0.8], [0.45, 0.62], [0.55, 0.6]], 500, true)], at: [300, 900, 1600, 2400, 3300] },
  { name: '04-skeeball', steps: [...solo('alley'), flick([0.5, 0.86], [0.5, 0.58])], at: [500, 900, 1300, 1800, 2600] },
  { name: '05-popashot', steps: [...solo('hoops'), flick([0.5, 0.84], [0.5, 0.52])], at: [350, 600, 850, 1100, 1500] },
  { name: '06-bowling', steps: [...solo('bowling'), drag([[0.71, 0.9], [0.6, 0.86], [0.5, 0.84]], 700, true), flick([0.5, 0.86], [0.5, 0.77], 110)], at: [900, 1500, 2100, 2700, 3400] },
  { name: '07-darts', steps: [...solo('darts'), flick([0.5, 0.86], [0.5, 0.6]), wait(1800), flick([0.48, 0.86], [0.47, 0.6]), wait(1800), flick([0.52, 0.86], [0.53, 0.6])], at: [250, 600, 1000, 1500] },
  { name: '08-cornhole', steps: [...solo('cornhole'), flick([0.5, 0.86], [0.5, 0.6]), wait(3200), flick([0.5, 0.86], [0.5, 0.6])], at: [400, 800, 1200, 1700, 2500] },
  { name: '09-shuffleboard', steps: [...solo('shuffleboard'), flick([0.5, 0.86], [0.5, 0.64], 130)], at: [500, 1200, 2000, 3000, 4500] },
  { name: '10-pingpong', steps: [...solo('tabletennis'), flick([0.5, 0.82], [0.5, 0.6], 150)], at: [400, 800, 1200, 1700, 2300] },
  { name: '11-foosball', steps: [...solo('foosball'), drag([[0.5, 0.75], [0.56, 0.72], [0.44, 0.7]], 700, true)], at: [500, 1200, 2000, 3000, 4200] },
  { name: '12-setup', steps: [click('#way-single'), wait(700), click('#way-one'), wait(900), click('#game-picker .game-card[data-game="bowling"]'), wait(1500)], at: [0] },
  { name: '13-pair', steps: [click('#way-duo'), wait(2500)], at: [0] },
];

// The shots may come from recipe files instead: `shots=<file.mjs or folder>`, each exporting
// `default (h, device) => [{ name, steps, at }]` with h = { solo, flick, drag, wait, click, js }.
let shots = SHOTS;
if (args.shots) {
  // one recipe file, or a folder of them (taken in name order)
  const files = statSync(args.shots).isDirectory() ? readdirSync(args.shots).filter((f) => f.endsWith('.mjs')).sort().map((f) => join(args.shots, f)) : [args.shots];
  shots = [];
  for (const f of files) shots.push(...(await import(pathToFileURL(f).href)).default({ solo, flick, drag, wait, click, js }, args.device || 'ipad'));
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const profile = join(tmpdir(), 'rr-shots-profile-' + process.pid);
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--use-angle=metal', '--enable-gpu', '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--no-first-run', `--window-size=${DEV.w},${DEV.h}`, 'about:blank'], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) {
      try {
        await fetch(`http://127.0.0.1:${PORT}/json/version`);
        break;
      } catch {
        await sleep(200);
      }
    }
    for (const shot of shots) {
      if (ONLY && !ONLY.some((o) => shot.name.includes(o))) continue;
      await take(shot);
    }
  } finally {
    chrome.kill();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true });
  }
}

async function take(shot) {
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  const errors = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) {
      waiting.get(d.id)(d);
      waiting.delete(d.id);
    } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  };
  const send = (method, params = {}) =>
    new Promise((res) => {
      const n = ++id;
      waiting.set(n, res);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const px = ([x, y]) => ({ x: Math.round(x * DEV.w), y: Math.round(y * DEV.h) });
  const touch = (type, p) => send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ ...px(p), id: 1, radiusX: 8, radiusY: 8, force: 1 }] : [] });
  const path = async (pts, ms) => {
    // through every point, a move about every 16 ms
    const legs = pts.length - 1;
    const steps = Math.max(2, Math.round(ms / 16 / legs));
    for (let l = 0; l < legs; l++) {
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        await touch('touchMove', [pts[l][0] + (pts[l + 1][0] - pts[l][0]) * t, pts[l][1] + (pts[l + 1][1] - pts[l][1]) * t]);
        await sleep(16);
      }
    }
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: DEV.w, height: DEV.h, deviceScaleFactor: DEV.dpr, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', { userAgent: DEV.ua, platform: DEV.q === 'ipad' ? 'iPad' : 'iPhone' });
  await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: DEV.safe.top, bottom: DEV.safe.bottom, left: 0, right: 0 } });
  // `before`: script run in the page ahead of its own (a stand-in for something only the app has)
  if (shot.before) await send('Page.addScriptToEvaluateOnNewDocument', { source: shot.before });
  await send('Page.navigate', { url: `${BASE}?link=fake&device=${DEV.q}${shot.query || ''}` });
  await sleep(2500);

  let held = false;
  for (const st of shot.steps) {
    if (st.wait) await sleep(st.wait);
    else if (st.click) {
      const r = await send('Runtime.evaluate', { expression: `(() => { const e = document.querySelector(${JSON.stringify(st.click)}); if (e) e.click(); return !!e; })()`, returnByValue: true });
      if (!r.result?.result?.value) console.log(`  ${shot.name}: nothing at ${st.click}`);
    } else if (st.js) await send('Runtime.evaluate', { expression: st.js, awaitPromise: true });
    else if (st.flick) {
      if (held) await touch('touchEnd'), (held = false), await sleep(60);
      await touch('touchStart', st.flick.from);
      if (st.flick.hold) await sleep(st.flick.hold);
      await path([st.flick.from, st.flick.to], st.flick.ms);
      await touch('touchEnd');
    } else if (st.drag) {
      if (!held) await touch('touchStart', st.drag.pts[0]);
      await path(st.drag.pts, st.drag.ms);
      held = st.drag.keep;
      if (!held) await touch('touchEnd');
    }
  }
  const t0 = Date.now();
  const times = FRAMES ? shot.at : shot.at.slice(0, 1);
  for (let i = 0; i < times.length; i++) {
    const due = t0 + times[i] - Date.now();
    if (due > 0) await sleep(due);
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const file = join(OUT, FRAMES && shot.at.length > 1 ? `${shot.name}-f${i + 1}.png` : `${shot.name}.png`);
    writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  }
  if (held) await touch('touchEnd');
  console.log(`${shot.name}: ${times.length} frame(s)${errors.length ? ', page errors: ' + errors.slice(0, 2).join(' | ') : ''}`);
  await send('Page.close');
  ws.close();
}

await main();
