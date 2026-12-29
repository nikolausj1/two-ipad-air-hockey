// The designed App Store pictures: raw screenshots set in drawn devices on the game's colours, with a headline.
//
//   node tools/store-shots/design.mjs <raw folder> <out folder> device=ipad|iphone [only=01,02]
//
// The raw folder holds the PNGs the capture tools saved for that device. Each slide below names the
// files it uses. Output is exactly Apple's size: iPad 13-inch 2064 x 2752, iPhone 6.9-inch 1320 x 2868.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [RAW, OUT] = process.argv.slice(2, 4).map((p) => resolve(p));
const args = Object.fromEntries(process.argv.slice(4).map((a) => a.split('=')));
const device = args.device || 'ipad';
const ONLY = args.only ? args.only.split(',') : null;
const D = device === 'ipad' ? { W: 2064, H: 2752, sw: 2064, sh: 2752, noun: 'iPad', nouns: 'iPads' } : { W: 1320, H: 2868, sw: 1320, sh: 2868, noun: 'iPhone', nouns: 'iPhones' };

const slides = (await import(pathToFileURL(resolve(args.slides || join(import.meta.dirname, 'slides.mjs'))).href)).default(D, device, RAW);

const img = (name) => {
  const f = join(RAW, name + '.png');
  if (!existsSync(f)) throw new Error('missing raw picture: ' + f);
  return pathToFileURL(f).href;
};

/** One drawn device, `w` px wide, showing a raw screenshot (turned half round for the far device of a pair). */
function dev(name, w, { flip = false } = {}) {
  const h = (w * D.sh) / D.sw;
  const bez = device === 'ipad' ? w * 0.034 : w * 0.036;
  const rad = device === 'ipad' ? w * 0.062 : w * 0.165;
  return `<div class="dev" style="width:${w}px;height:${h}px;padding:${bez}px;border-radius:${rad}px">
    <div class="scr" style="border-radius:${rad - bez}px"><img src="${img(name)}" style="${flip ? 'transform:rotate(180deg)' : ''}"></div></div>`;
}

function body(s) {
  const U = D.W / 100; // one hundredth of the width
  const head = `<div class="head ${s.headAt || 'top'}" style="${s.headStyle || ''}"><h1>${s.title}</h1>${s.sub ? `<p>${s.sub}</p>` : ''}</div>`;
  let stage = '';
  if (s.kind === 'pair') {
    // Two devices top edge to top edge: one long table, lying across the picture at an angle.
    const w = (s.w || (device === 'ipad' ? 50 : 62)) * U;
    const ang = s.angle ?? 28;
    stage = `<div class="lay" style="left:${s.x ?? 50}%;top:${s.y ?? 56}%;transform:translate(-50%,-50%) rotate(${ang}deg)">
      <div class="col">${dev(s.far, w, { flip: true })}${dev(s.near, w)}</div></div>`;
  } else if (s.kind === 'single') {
    const w = (s.w || (device === 'ipad' ? 66 : 78)) * U;
    stage = `<div class="lay" style="left:${s.x ?? 50}%;top:${s.y ?? 60}%;transform:translate(-50%,-50%) rotate(${s.angle ?? 0}deg)">${dev(s.shot, w)}</div>`;
  } else if (s.kind === 'fan') {
    // Several screens side by side, the middle one in front.
    const w = (s.w || (device === 'ipad' ? 44 : 50)) * U;
    const n = s.shots.length;
    stage = s.shots
      .map((name, i) => {
        const k = i - (n - 1) / 2;
        return `<div class="lay" style="left:${50 + k * (s.spread || 31)}%;top:${(s.y ?? 62) + Math.abs(k) * (s.drop ?? 3)}%;z-index:${10 - Math.abs(k) * 2};transform:translate(-50%,-50%) rotate(${k * (s.tilt ?? 5)}deg) scale(${1 - Math.abs(k) * 0.08})">${dev(name, w)}</div>`;
      })
      .join('');
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:${D.W}px;height:${D.H}px;overflow:hidden}
  body{position:relative;background:${s.bg || 'radial-gradient(120% 90% at 50% 38%, #1d5a45 0%, #123b2d 46%, #0a221a 100%)'};font-family:"Avenir Next","Avenir",Futura,sans-serif;color:#f6ebd0}
  .stripes{position:absolute;left:0;right:0;height:${U * 2.7}px;background:linear-gradient(180deg,#d8432b 0 30%,transparent 30% 37%,#f58a2a 37% 66%,transparent 66% 73%,#f6b92b 73% 100%)}
  .head{position:absolute;left:${U * 6}px;right:${U * 6}px;z-index:30;text-align:center}
  .head.top{top:${D.H * 0.045}px}
  .head.bottom{bottom:${D.H * 0.05}px}
  .head.left{text-align:left}
  .head.left h1,.head.right h1{max-width:54%;font-size:${U * (device === 'ipad' ? 7.4 : 9.6)}px}
  .head.left p,.head.right p{max-width:40%}
  .head.right h1,.head.right p{margin-left:auto}
  .head.right{text-align:right}
  h1{margin:0;font-weight:900;font-size:${U * (device === 'ipad' ? 8.6 : 11.4)}px;line-height:1.02;letter-spacing:-.01em;text-shadow:0 ${U * 0.4}px 0 rgba(0,0,0,.28)}
  h1 b{color:#f6b92b;font-weight:900}
  p{margin:${U * 1.6}px 0 0;font-weight:700;font-size:${U * (device === 'ipad' ? 3.5 : 4.9)}px;line-height:1.2;color:#e9dcb8}
  .lay{position:absolute}
  .col{display:flex;flex-direction:column;gap:${U * 0.5}px}
  .dev{box-sizing:border-box;background:linear-gradient(145deg,#2b2d30,#0c0d0e 55%,#1d1f21);box-shadow:0 0 0 ${U * 0.16}px #3d4044, 0 ${U * 2.4}px ${U * 5}px rgba(0,0,0,.55), 0 ${U * 0.6}px ${U * 1.2}px rgba(0,0,0,.5)}
  .scr{width:100%;height:100%;overflow:hidden;background:#000}
  .scr img{display:block;width:100%;height:100%;object-fit:cover}
  </style></head><body>
  ${s.stripes === false ? '' : `<div class="stripes" style="${s.stripesAt === 'bottom' ? 'bottom:0' : 'top:0'}"></div>`}
  ${stage}${head}</body></html>`;
}

mkdirSync(OUT, { recursive: true });
const work = join(tmpdir(), 'rr-design-' + process.pid);
mkdirSync(work, { recursive: true });
for (const s of slides) {
  if (ONLY && !ONLY.some((o) => s.name.includes(o))) continue;
  const page = join(work, s.name + '.html');
  writeFileSync(page, body(s));
  const out = join(OUT, s.name + '.png');
  const r = spawnSync(CHROME, ['--headless=new', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${D.W},${D.H}`, `--user-data-dir=${join(work, 'profile')}`, '--allow-file-access-from-files', `--screenshot=${out}`, pathToFileURL(page).href], { stdio: 'ignore' });
  console.log(r.status === 0 && existsSync(out) ? 'made' : 'FAILED', s.name);
}
rmSync(work, { recursive: true, force: true });
