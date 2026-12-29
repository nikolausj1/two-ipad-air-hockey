// Two paired devices playing one game, for the App Store pictures that show the long table.
//
//   python3 tools/dev-server.py 8090 &
//   node tools/recroom-store-pair.mjs <out folder> [device=ipad|iphone] [game=airhockey] [look=0] [port=9350]
//
// Two tabs of one headless Chrome pair over the page's stand-in link (`?link=fake`), the host starts
// the game on both, both are touched, and each tab's frames are saved as <game>-a-fN.png (the host)
// and <game>-b-fN.png (the guest). On a real table the guest's device lies turned half round.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:8090/recroom/';
const DEVICES = {
  ipad: { w: 1032, h: 1376, dpr: 2, q: 'ipad', ua: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', safe: { top: 0, bottom: 20 } },
  iphone: { w: 440, h: 956, dpr: 3, q: 'iphone', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', safe: { top: 62, bottom: 34 } },
};
const args = Object.fromEntries(process.argv.slice(3).map((a) => a.split('=')));
const OUT = process.argv[2];
if (!OUT) throw new Error('usage: node tools/recroom-store-pair.mjs <out folder> [device=] [game=] [look=] [port=]');
const DEV = DEVICES[args.device || 'ipad'];
const GAME = args.game || 'airhockey';
const PORT = Number(args.port) || 9350;
const TIMES = (args.at || '1500,2500,3500,4500,6000,8000').split(',').map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open() {
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) waiting.get(d.id)(d), waiting.delete(d.id);
  };
  const send = (method, params = {}) =>
    new Promise((res) => {
      const n = ++id;
      waiting.set(n, res);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: DEV.w, height: DEV.h, deviceScaleFactor: DEV.dpr, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', { userAgent: DEV.ua, platform: DEV.q === 'ipad' ? 'iPad' : 'iPhone' });
  await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: DEV.safe.top, bottom: DEV.safe.bottom, left: 0, right: 0 } });
  // Both tabs must keep drawing though neither is in front.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.setWebLifecycleState', { state: 'active' });
  await send('Page.navigate', { url: `${BASE}?link=fake&device=${DEV.q}` });
  const px = ([x, y]) => ({ x: Math.round(x * DEV.w), y: Math.round(y * DEV.h) });
  const touch = (type, p) => send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ ...px(p), id: 1, radiusX: 8, radiusY: 8, force: 1 }] : [] });
  return {
    send,
    touch,
    click: async (sel) => {
      const r = await send('Runtime.evaluate', { expression: `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e) e.click(); return !!e; })()`, returnByValue: true });
      if (!r.result?.result?.value) console.log('nothing at', sel);
    },
    eval: async (code) => (await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true })).result?.result?.value,
    shot: async (file) => writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')),
    close: () => ws.close(),
  };
}

mkdirSync(OUT, { recursive: true });
const profile = join(tmpdir(), 'rr-pair-profile-' + process.pid);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--use-angle=metal', '--enable-gpu', '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--window-size=${DEV.w},${DEV.h}`, 'about:blank'], { stdio: 'ignore' });
try {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/json/version`);
      break;
    } catch {
      await sleep(200);
    }
  }
  const a = await open();
  await sleep(2500);
  await a.click('#way-duo');
  await sleep(1500);
  const b = await open();
  await sleep(2500);
  await b.click('#way-duo');
  await sleep(6000);
  await a.shot(join(OUT, `${GAME}-room-a.png`));
  await a.click(`#game-picker .game-card[data-game="${GAME}"]`);
  await sleep(1000);
  if (args.look != null) await a.click(`#setup-look [data-look="${args.look}"]`), await sleep(500);
  if (args.style != null) await a.click(`#setup-style [data-style="${args.style}"]`), await sleep(500);
  await a.shot(join(OUT, `${GAME}-setup-a.png`));
  await a.click('#btn-room-start');
  await sleep(Number(args.settle) || 6000);
  // The seam-gap bar on the guest, and anything else a recipe names, is tapped away.
  for (const t of [a, b]) await t.eval(`(() => { const e = document.querySelector('#calib-done'); if (e && e.offsetParent) e.click(); })()`);
  for (const sel of (args.tap || '').split(';').filter(Boolean)) await a.click(sel), await b.click(sel), await sleep(600);
  await sleep(800);

  // plan=<file.mjs>: the game's own moves. It exports `default async (h)` with h = { a, b, device, sleep,
  // flick(tab, from, to, ms), drag(tab, points, ms), both(label) } and saves frames itself with `both`.
  if (args.plan) {
    const flick = async (t, from, to, ms = 140) => {
      await t.touch('touchStart', from);
      const n = Math.max(2, Math.round(ms / 16));
      for (let i = 1; i <= n; i++) await t.touch('touchMove', [from[0] + ((to[0] - from[0]) * i) / n, from[1] + ((to[1] - from[1]) * i) / n]), await sleep(16);
      await t.touch('touchEnd');
    };
    const drag = async (t, pts, ms = 600, keep = false) => {
      await t.touch('touchStart', pts[0]);
      const n = Math.max(2, Math.round(ms / 16 / (pts.length - 1)));
      for (let l = 0; l < pts.length - 1; l++) for (let i = 1; i <= n; i++) await t.touch('touchMove', [pts[l][0] + ((pts[l + 1][0] - pts[l][0]) * i) / n, pts[l][1] + ((pts[l + 1][1] - pts[l][1]) * i) / n]), await sleep(16);
      if (!keep) await t.touch('touchEnd');
    };
    const both = (label) => Promise.all([a.shot(join(OUT, `${GAME}-a-${label}.png`)), b.shot(join(OUT, `${GAME}-b-${label}.png`))]);
    await (await import(pathToFileURL(resolve(args.plan)).href)).default({ a, b, device: DEV.q, sleep, flick, drag, both });
    console.log('done', GAME, 'by plan');
    a.close();
    b.close();
    throw { finished: true };
  }

  // Both players move about: a finger held down on each, wandering in its own half.
  const wander = async (t, seed) => {
    await t.touch('touchStart', [0.5, 0.75]);
    const t0 = Date.now();
    while (Date.now() - t0 < TIMES[TIMES.length - 1] + 500) {
      const s = (Date.now() - t0) / 1000;
      await t.touch('touchMove', [0.5 + 0.3 * Math.sin(s * 2.3 + seed), 0.66 + 0.12 * Math.sin(s * 3.1 + seed * 2)]);
      await sleep(16);
    }
    await t.touch('touchEnd');
  };
  // move=wander (both hold a finger and roam), move=flick (the host flicks: flick=x1,y1,x2,y2,ms), move=serve (flick, then roam)
  const mode = args.move || 'wander';
  const flickOn = async (t) => {
    const [x1, y1, x2, y2, ms] = (args.flick || '0.5,0.86,0.5,0.62,140').split(',').map(Number);
    await t.touch('touchStart', [x1, y1]);
    const n = Math.max(2, Math.round(ms / 16));
    for (let i = 1; i <= n; i++) await t.touch('touchMove', [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]), await sleep(16);
    await t.touch('touchEnd');
  };
  if (mode !== 'wander') await flickOn(a);
  const moving = mode === 'flick' ? Promise.resolve() : Promise.all([wander(a, 0), wander(b, 1.7)]);
  const t0 = Date.now();
  for (let i = 0; i < TIMES.length; i++) {
    const due = t0 + TIMES[i] - Date.now();
    if (due > 0) await sleep(due);
    await Promise.all([a.shot(join(OUT, `${GAME}-a-f${i + 1}.png`)), b.shot(join(OUT, `${GAME}-b-f${i + 1}.png`))]);
  }
  await moving;
  console.log('done', GAME, TIMES.length, 'frames each');
  a.close();
  b.close();
} catch (e) {
  if (!e || !e.finished) throw e;
} finally {
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
