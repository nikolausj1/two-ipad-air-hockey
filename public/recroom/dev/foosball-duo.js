// Foosball on two iPads in one window: two iframes head to toe, each dev/foosball.html on a
// BroadcastChannel (the top one is the guest, turned half a turn by CSS; the bottom one the host),
// with a gap between like the seam. Buttons cut and restore the link (both frames are told by
// postMessage) and reload either frame. Each frame is a whole page of the real game: its own runner,
// booth and audio.
//
// URL: ?lat=<ms>  a delay added each way   &gap=<px> the seam gap
//      (default 83, which is 16 mm)   &target=5|7|10 &handles=1|2 ...any foosball.html option
//      &scale=<k> stage scale (default: fit the window)   &ui=0 hides the bar
//      &chan=<name> the BroadcastChannel (default: a fresh one for this page)
// &scene=arcade|retro|cosmic is the host's scene (the guest takes the host's from its `cfg`).
// &view=0|1 sets both frames; &hview= and &gview= one of them.
// Console: __duo.frames.host / .guest, __duo.post(msg), __duo.setLook(i, 'host' | 'guest').

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
if (qs.get('ui') === '0') document.body.classList.add('ui0');
const W = 820;
const H = 1180;
const G = qs.has('gap') ? Number(qs.get('gap')) : 83;
const LAT = Number(qs.get('lat')) || 0;
const CHAN = qs.get('chan') || 'foosball-duo-' + Math.random().toString(36).slice(2, 8);

const own = new Set(['scale', 'ui', 'chan', 'mode', 'hview', 'gview']);
function frameUrl(mode) {
  const u = new URLSearchParams();
  for (const [k, v] of qs) if (!own.has(k)) u.set(k, v);
  u.set('mode', mode);
  const v = qs.get(mode === 'host' ? 'hview' : 'gview');
  if (v !== null) u.set('view', v);
  u.set('chan', CHAN);
  u.set('gap', String(G));
  u.set('status', '1');
  return `foosball.html?${u}`;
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
$('cut').addEventListener('click', () => post({ t: 'dev-link', up: false }));
$('restore').addEventListener('click', () => post({ t: 'dev-link', up: true }));
$('reloadTop').addEventListener('click', () => frames.guest.contentWindow.location.reload());
$('reloadBottom').addEventListener('click', () => frames.host.contentWindow.location.reload());
$('lat').value = String(LAT);
$('latv').textContent = String(LAT);
$('lat').addEventListener('change', () => {
  const u = new URLSearchParams(location.search);
  u.set('lat', $('lat').value);
  u.set('chan', CHAN);
  location.search = u.toString();
});

function line(name, w) {
  try {
    const a = w.__fb;
    const p = a && a.play;
    if (!p) return `${name}: (no runner yet)`;
    const s = p.match;
    const d = p.link.stats;
    return `${name}: ${s.phase} ${s.score.join('-')}${p.held ? `  held (${p.link.why})` : ''}${p.overShown ? '  result' : ''}\n   sent ${a.link.sent} got ${a.link.got}  ${a.link.up ? 'link up' : 'LINK CUT'}\n   round trip ${Math.round(d.trip ?? 0)} ms  replays ${d.replays}  ball put ${d.jumps}  err ${(w.__fbErrors || []).length}`;
  } catch {
    return `${name}: (loading)`;
  }
}
setInterval(() => {
  $('stat').textContent = line('guest (top)', frames.guest.contentWindow) + '\n' + line('host (bottom)', frames.host.contentWindow);
}, 500);
const setLook = (i, side = 'host') => frames[side].contentWindow.__fb.setLook(i);
window.__duo = { frames, post, setLook, get chan() { return CHAN; } };
