#!/usr/bin/env python3
"""Writes app-store/index.html: one page to look over every App Store picture.
Run from the repo root: python3 tools/store-shots/review.py   (then open app-store/index.html, or serve the folder)"""
import os, html, time
R = 'app-store'
def pngs(d):
    p = os.path.join(R, d)
    return sorted(f for f in os.listdir(p) if f.endswith('.png')) if os.path.isdir(p) else []
def fig(d, f, cls=''):
    return f'<figure class="{cls}"><a href="{d}/{f}" target="_blank"><img loading="lazy" src="{d}/{f}?v={int(os.path.getmtime(os.path.join(R, d, f)))}"></a><figcaption>{html.escape(f[:-4])}</figcaption></figure>'
def grid(d, cls=''):
    fs = pngs(d)
    return f'<div class="grid {cls}">' + ''.join(fig(d, f) for f in fs) + '</div>' if fs else '<p class="none">Nothing here yet.</p>'
def pairs(d):
    fs = pngs(d); out = []
    for f in fs:
        if not f.endswith('-near.png'): continue
        far = f.replace('-near.png', '-far.png')
        if far not in fs: continue
        v = int(os.path.getmtime(os.path.join(R, d, f)))
        out.append(f'<figure class="pair"><div class="table"><img class="far" loading="lazy" src="{d}/{far}?v={v}"><img loading="lazy" src="{d}/{f}?v={v}"></div><figcaption>{html.escape(f[:-9])}<br><small>two captures, the far one turned to face you</small></figcaption></figure>')
    return '<div class="grid pairs">' + ''.join(out) + '</div>' if out else '<p class="none">Nothing here yet.</p>'
page = f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>App Store pictures review</title><style>
body{{margin:0;padding:28px 32px 80px;background:#0d2a20;color:#f6ebd0;font:16px/1.4 "Avenir Next",Avenir,system-ui,sans-serif}}
h1{{margin:0 0 4px;font-size:30px;font-weight:900}} h1 b{{color:#f6b92b}}
h2{{margin:44px 0 4px;font-size:22px;font-weight:900;border-top:3px solid #f58a2a;padding-top:14px}}
h3{{margin:22px 0 8px;font-size:15px;letter-spacing:.12em;text-transform:uppercase;color:#f6b92b}}
p{{margin:4px 0 10px;max-width:70ch;color:#e3d6b2}} .none{{opacity:.6;font-style:italic}}
nav a{{color:#f6b92b;margin-right:18px;font-weight:800}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px}}
.grid.phone{{grid-template-columns:repeat(auto-fill,minmax(160px,1fr))}}
.grid.pairs{{grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}}
figure{{margin:0}} figure img{{display:block;width:100%;border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.5);background:#000}}
figcaption{{margin-top:6px;font-size:13px;font-weight:700;color:#e3d6b2;word-break:break-word}} small{{font-weight:500;opacity:.7}}
.table{{display:flex;flex-direction:column;gap:3px;background:#000;padding:5px;border-radius:12px}} .table img{{border-radius:6px;box-shadow:none}} .table .far{{transform:rotate(180deg)}}
</style></head><body>
<h1>REC <b>ROOM</b> · App Store pictures</h1>
<p>Updated {time.strftime("%Y-%m-%d %H:%M")}. Click a picture to open it at full size. Work in progress: games still being captured show as missing.</p>
<nav><a href="#designed">Designed</a><a href="#two">Two devices</a><a href="#clean">Clean screenshots</a><a href="#other">Other images</a></nav>
<h2 id="designed">1 · Designed App Store images</h2><p>What would be uploaded. iPad 13-inch is 2064 × 2752, iPhone 6.9-inch is 1320 × 2868.</p>
<h3>iPad</h3>{grid('designed/ipad')}<h3>iPhone</h3>{grid('designed/iphone', 'phone')}
<h2 id="two">2 · Two-device captures</h2><p>Real paired games: each device's own screenshot, shown here end to end as they lie on a table. The separate files are in raw/ipad-pairs and raw/iphone-pairs.</p>
<h3>Two iPads</h3>{pairs('raw/ipad-pairs')}<h3>Two iPhones</h3>{pairs('raw/iphone-pairs')}
<h2 id="clean">3 · Clean screenshots</h2><p>Straight from the game at Apple's sizes, nothing added.</p>
<h3>iPad</h3>{grid('raw/ipad')}<h3>iPhone</h3>{grid('raw/iphone', 'phone')}
<h2 id="other">4 · Other store images</h2>{grid('other')}
</body></html>'''
open(os.path.join(R, 'index.html'), 'w').write(page); print('wrote', os.path.join(R, 'index.html'))
