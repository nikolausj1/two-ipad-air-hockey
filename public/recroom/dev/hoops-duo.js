// Hoops on two iPads in one window: two iframes head to toe, each dev/hoops.html on a BroadcastChannel
// (the top one is the guest, turned half a turn by CSS; the bottom one the host), with a gap between like
// the seam. Buttons cut and restore the link (both frames are told by postMessage), reload either frame,
// and force a tie (a new game with both scripted shooters stopped, so it ends 0 to 0 and goes to overtime;
// "Let only the host shoot" ends an overtime).
// Each frame is a whole page of the real game: its own runner, booth, audio and WebGL context.
//
// URL: ?auto=hook|1|0   the shooters: hook (through the table's own methods, default), 1 (real pointer
//                       events on each canvas), 0 (none: drive the frames yourself)
//      &lat=<ms> a delay added each way   &gap=<px> the seam gap (default 83)   &roundS=<s> ...any hoops.html
//      option (tuning keys, err, again=1)   &scale=<k>  stage scale (default: fit the window)   &ui=0 hides the bar
//      &chan=<name> the BroadcastChannel (default: a fresh one for this page)
//      &style=0|1|2 the host's style (Own hoop, Flat, One view; the guest takes it from the host's cfg)   &askStyle=<i> / &hostStyle=<i> &askAt=<ms>  change it mid-game
//      &look=0|1|2 the host's scene (the guest takes it from the host's cfg)   &askLook=<i> / &hostLook=<i> &askAt=<ms>  change it mid-game
// See docs/rec-room/CONTRACT-hoops.md section 24.

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
if (qs.get('ui') === '0') document.body.classList.add('ui0');
const W = 820;
const H = 1180;
let G = qs.has('gap') ? Number(qs.get('gap')) : 83;
const LAT = Number(qs.get('lat')) || 0;
const CHAN = qs.get('chan') || 'hoops-duo-' + Math.random().toString(36).slice(2, 8);

const own = new Set(['scale', 'ui', 'chan', 'mode', 'link']);
function frameUrl(mode) {
  const u = new URLSearchParams();
  for (const [k, v] of qs) if (!own.has(k)) u.set(k, v);
  if (!u.has('auto')) u.set('auto', 'hook');
  u.set('mode', mode);
  u.set('link', 'bc');
  u.set('chan', CHAN);
  u.set('gap', String(G));
  u.set('status', '1');
  return `hoops.html?${u}`;
}

const stage = $('stage');
const frames = {};
for (const mode of ['guest', 'host']) {
  const f = document.createElement('iframe');
  f.className = mode === 'guest' ? 'top' : 'bottom';
  f.title = mode === 'guest' ? 'The guest iPad (turned)' : 'The host iPad';
  f.setAttribute('allow', 'autoplay');
  frames[mode] = f;
  stage.append(f);
}
// the host loads first, the guest asks it for the world as main.js's guest does
frames.host.src = frameUrl('host');
setTimeout(() => (frames.guest.src = frameUrl('guest')), 250);

function layout() {
  const total = 2 * H + G;
  const bar = document.body.classList.contains('ui0') ? 0 : 286;
  const k = qs.has('scale') ? Number(qs.get('scale')) : Math.min(1, (innerHeight - 8) / total, (innerWidth - bar - 8) / W);
  stage.style.width = `${W}px`;
  stage.style.height = `${total}px`;
  stage.style.transform = `scale(${k})`;
  frames.guest.style.top = '0px';
  frames.host.style.top = `${H + G}px`;
}
layout();
addEventListener('resize', layout);

const post = (d) => {
  for (const f of Object.values(frames)) {
    try {
      f.contentWindow.postMessage(d, location.origin);
    } catch {
      /* not loaded */
    }
  }
};
// the scene: the host's table applies it and tells the guest's; a guest's `setLook` asks the host
function setLook(who, i) {
  try {
    frames[who].contentWindow.__hp.play.setLook(i);
    setTimeout(() => {
      // (headless runs read the title with --dump-dom)
      try { document.title = `scene: host ${frames.host.contentWindow.__hp.play.look}, guest ${frames.guest.contentWindow.__hp.play.look}`; } catch { /* not ready */ }
    }, 700);
  } catch {
    /* not ready */
  }
}
for (const b of document.querySelectorAll('button.look')) b.addEventListener('click', () => setLook(b.dataset.who, Number(b.dataset.look)));
// &askLook=<i> [&askAt=<ms>]: the guest asks for a scene once the game is under way (screenshots, the live check)
if (qs.has('askLook')) setTimeout(() => setLook('guest', Number(qs.get('askLook'))), Number(qs.get('askAt')) || 6000);
if (qs.has('hostLook')) setTimeout(() => setLook('host', Number(qs.get('hostLook'))), Number(qs.get('askAt')) || 6000);

// the style: the host's table keeps it and tells the guest's; a guest's `setStyle` asks the host. The line shows in the title.
function setStyle(who, i) {
  try {
    const line = frames[who].contentWindow.__hp.play.setStyle(i);
    document.title = `style ${who} -> ${i}: ${line}`;
    setTimeout(() => {
      try { document.title += ` | now host ${frames.host.contentWindow.__hp.play.style} (shown ${frames.host.contentWindow.__hp.play.styleShown}), guest ${frames.guest.contentWindow.__hp.play.style} (shown ${frames.guest.contentWindow.__hp.play.styleShown})`; } catch { /* not ready */ }
    }, 700);
  } catch {
    /* not ready */
  }
}
for (const b of document.querySelectorAll('button.style')) b.addEventListener('click', () => setStyle(b.dataset.who, Number(b.dataset.style)));
// &askStyle=<i> / &hostStyle=<i> [&askAt=<ms>]: change the style once the game is under way
if (qs.has('askStyle')) setTimeout(() => setStyle('guest', Number(qs.get('askStyle'))), Number(qs.get('askAt')) || 6000);
if (qs.has('hostStyle')) setTimeout(() => setStyle('host', Number(qs.get('hostStyle'))), Number(qs.get('askAt')) || 6000);

$('cut').addEventListener('click', () => post({ t: 'dev-link', up: false }));
$('restore').addEventListener('click', () => post({ t: 'dev-link', up: true }));
// A tie needs both players on the same score: stop both shooters and start a new game (0 to 0), so the round
// ends level and goes to overtime (up to three, then a draw); "Resume" lets them shoot again, so one ends it.
$('tie').addEventListener('click', () => {
  post({ t: 'dev-shooting', on: false });
  try {
    frames.host.contentWindow.__hp.play.restart();
  } catch {
    /* not ready */
  }
});
$('resume').addEventListener('click', () => post({ t: 'dev-shooting', on: true }));
$('resumeHost').addEventListener('click', () => {
  try {
    frames.host.contentWindow.postMessage({ t: 'dev-shooting', on: true }, location.origin);
  } catch {
    /* not ready */
  }
});
// a reload keeps the same page address (same channel, a new boot id)
$('reloadTop').addEventListener('click', () => frames.guest.contentWindow.location.reload());
$('reloadBottom').addEventListener('click', () => frames.host.contentWindow.location.reload());
$('gap').value = String(G);
$('gapv').textContent = String(G);
let gapT = 0;
$('gap').addEventListener('input', () => {
  G = Number($('gap').value);
  $('gapv').textContent = String(G);
  layout();
  clearTimeout(gapT);
  gapT = setTimeout(() => {
    try {
      const w = frames.host.contentWindow;
      w.__hp.play.requestCfg({ W, H, G });
    } catch {
      /* not ready */
    }
  }, 120);
});
$('lat').value = String(LAT);
$('latv').textContent = String(LAT);
$('lat').addEventListener('change', () => {
  const u = new URLSearchParams(location.search);
  u.set('lat', $('lat').value);
  u.set('chan', CHAN);
  location.search = u.toString();
});

// a status line from each frame
function line(name, w) {
  try {
    const h = w.__h;
    const p = h && h.play;
    if (!p) return `${name}: (no runner yet)`;
    const t = p.table;
    const g = p.game;
    return `${name}: ${t.phase} ${p.stage} part ${t.part}  score ${g.score}  ${g.baskets}/${g.shots}  linked ${t.linked ? 'yes' : 'NO'}${p.overShown ? '  result' : ''}\n   sent ${h.link.sent} got ${h.link.got} dropped ${h.link.dropped}  ${h.link.up ? 'link up' : 'LINK CUT'}  err ${(w.__hpErrors || []).length}`;
  } catch {
    return `${name}: (loading)`;
  }
}
setInterval(() => {
  $('stat').textContent = line('guest (top)', frames.guest.contentWindow) + '\n' + line('host (bottom)', frames.host.contentWindow);
}, 500);
window.__duo = { frames, post, get chan() { return CHAN; } };
