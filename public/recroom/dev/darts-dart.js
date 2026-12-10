// Dev page for the dart: nine darts at several poses, sizes and grounds.
// URL: view=sheet|sizes|shadow|spin, ground=board|floor|both, dpr=1|2, roll=<radians>, shot=1 (no controls),
// and look=N&set=N&pitch=R&yaw=R&len=N for one dart drawn large.
import { createDartArt, DART_STYLES } from '../games/darts/dartart.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
if (qs.get('shot') === '1') document.body.classList.add('shot');
const VIEWS = ['sheet', 'sizes', 'shadow', 'spin'];
for (const v of VIEWS) $('view').add(new Option(v, v));
$('view').value = qs.get('view') || 'sheet';
$('ground').value = qs.get('ground') || 'both';
$('dpr').value = qs.get('dpr') || '2';
$('roll').value = qs.get('roll') || '0.4';

const art = createDartArt();
const cv = $('c');

// a stand-in for the bristle board (dark sisal with bright beds) and the floor (worn boards, a mat)
function boardGround(g, x, y, w, h, look) {
  const cols = [['#2a2118', '#d8c9a0'], ['#1b1d22', '#f1efe6'], ['#050509', '#0b1a22']][look];
  g.fillStyle = cols[0];
  g.fillRect(x, y, w, h);
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  for (let i = -h; i < w; i += 46) {
    g.fillStyle = (i / 46) % 2 ? cols[1] : cols[0];
    g.globalAlpha = look === 2 ? 0.5 : 0.85;
    g.beginPath();
    g.moveTo(x + i, y);
    g.lineTo(x + i + 23, y);
    g.lineTo(x + i + 23 + h * 0.2, y + h);
    g.lineTo(x + i + h * 0.2, y + h);
    g.fill();
  }
  g.restore();
}

function floorGround(g, x, y, w, h, look) {
  const base = ['#6b4a2c', '#3a2750', '#06060a'][look];
  g.fillStyle = base;
  g.fillRect(x, y, w, h);
  g.strokeStyle = ['rgba(0,0,0,0.35)', 'rgba(255,255,255,0.12)', 'rgba(60,255,255,0.35)'][look];
  g.lineWidth = 1.5;
  for (let i = 0; i < h; i += 40) {
    g.beginPath();
    g.moveTo(x, y + i);
    g.lineTo(x + w, y + i);
    g.stroke();
  }
}

function ground(g, kind, x, y, w, h, look) {
  (kind === 'board' ? boardGround : floorGround)(g, x, y, w, h, look);
}

function label(g, text, x, y) {
  g.save();
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.font = '11px system-ui, sans-serif';
  g.fillText(text, x, y);
  g.restore();
}

const POSES = [
  { name: 'side', len: 130, yaw: 0, pitch: 0 },
  { name: '45 deg', len: 130, yaw: -0.8, pitch: 0.55 },
  { name: 'stuck 1.15', len: 130, yaw: -1.1, pitch: 1.15 },
  { name: 'end on', len: 130, yaw: -1.2, pitch: 1.5 },
  { name: 'len 30', len: 30, yaw: -0.2, pitch: 0.2 },
  { name: 'len 30 stuck', len: 30, yaw: -1.1, pitch: 1.15 },
];

function sheet(g, W, H, roll) {
  const which = $('ground').value;
  const grounds = which === 'both' ? ['board', 'floor'] : [which];
  const colW = 150;
  const rowH = 104;
  const blockW = POSES.length * colW + 60;
  grounds.forEach((kind, gi) => {
    const bx = gi * (blockW + 8);
    for (let look = 0; look < 3; look++) {
      for (let set = 0; set < 3; set++) {
        const y = (look * 3 + set) * rowH;
        ground(g, kind, bx, y, blockW, rowH, look);
        label(g, `look ${look} set ${set}`, bx + 4, y + 12);
        POSES.forEach((p, i) => {
          const px = bx + 60 + i * colW + 16;
          const py = y + (p.pitch > 0.4 ? rowH - 14 : rowH / 2 + 6);
          const pose = { x: px + (p.len > 100 ? 0 : 40), y: py, len: p.len, yaw: p.yaw, pitch: p.pitch, roll, alpha: 1 };
          art.shadow(g, pose, { look, set }, 0);
          art.draw(g, pose, { look, set });
        });
      }
    }
    POSES.forEach((p, i) => label(g, p.name, bx + 60 + i * colW + 16, 9 * rowH + 14));
  });
}

function sizes(g, W, H, roll) {
  // len 30, 120 and 400 side on, 45 degrees, stuck, for each set of one look at a time
  const look = Number(qs.get('look') || 0);
  const which = $('ground').value === 'floor' ? 'floor' : 'board';
  ground(g, which, 0, 0, W, H, look);
  for (let set = 0; set < 3; set++) {
    const y0 = 20 + set * 330;
    const row = [
      { len: 400, x: 20, yaw: 0, pitch: 0 },
      { len: 400, x: 460, yaw: -0.5, pitch: 0.6 },
      { len: 120, x: 20, y: 150, yaw: 0, pitch: 0 },
      { len: 120, x: 160, y: 150, yaw: -0.8, pitch: 0.5 },
      { len: 120, x: 300, y: 150, yaw: -1.1, pitch: 1.15 },
      { len: 120, x: 440, y: 150, yaw: -1.2, pitch: 1.5 },
      { len: 30, x: 600, y: 150, yaw: 0, pitch: 0 },
      { len: 30, x: 660, y: 150, yaw: -1.1, pitch: 1.15 },
    ];
    for (const r of row) {
      const pose = { x: r.x + 30, y: y0 + (r.y || 60) + 60, len: r.len, yaw: r.yaw, pitch: r.pitch, roll, alpha: 1 };
      art.shadow(g, pose, { look, set }, 0);
      art.draw(g, pose, { look, set });
    }
  }
}

function shadowView(g, W, H, roll) {
  const look = Number(qs.get('look') || 1);
  ground(g, 'floor', 0, 0, W / 2, H, look);
  ground(g, 'board', W / 2, 0, W / 2, H, look);
  [0, 60].forEach((lift, i) => {
    for (let set = 0; set < 3; set++) {
      for (const [gx, len] of [[0, 130], [W / 2, 130]]) {
        const pose = { x: gx + 40 + i * 190, y: 90 + set * 120, len, yaw: -0.3 - set * 0.2, pitch: 0.4 + set * 0.3, roll, alpha: 1 };
        // lifted darts are drawn higher on the screen, their shadow stays on the surface
        const drawn = { ...pose, y: pose.y - lift * 0.5, x: pose.x };
        art.shadow(g, pose, { look, set }, lift);
        art.draw(g, drawn, { look, set });
      }
    }
  });
  label(g, 'lift 0 (left), 60 (right)', 8, H - 8);
}

function spin(g, W, H, roll) {
  const look = Number(qs.get('look') || 0);
  ground(g, 'board', 0, 0, W, H, look);
  const pitches = [0, 0.3, 0.6, 0.9, 1.2, 1.45, 1.57];
  for (let r = 0; r < 3; r++) {
    pitches.forEach((p, i) => {
      const pose = { x: 30 + (i % 4) * 190, y: 60 + r * 250 + Math.floor(i / 4) * 110, len: 150, yaw: -0.9, pitch: p, roll: roll + r * 0.5, alpha: 1 };
      art.shadow(g, pose, { look, set: r }, 0);
      art.draw(g, pose, { look, set: r });
      label(g, `pitch ${p}`, pose.x, pose.y + 40);
    });
  }
}

function single(g, W, H) {
  const look = Number(qs.get('look') || 0);
  const set = Number(qs.get('set') || 1);
  const len = Number(qs.get('len') || 400);
  const pitch = Number(qs.get('pitch') || 0);
  const yaw = Number(qs.get('yaw') || 0);
  const roll = Number(qs.get('roll') || 0.4);
  ground(g, $('ground').value === 'floor' ? 'floor' : 'board', 0, 0, W, H, look);
  const pose = { x: W / 2 - Math.cos(yaw) * len * Math.cos(pitch) / 2, y: H / 2 - Math.sin(yaw) * len * Math.cos(pitch) / 2, len, yaw, pitch, roll, alpha: 1 };
  art.shadow(g, pose, { look, set }, 0);
  art.draw(g, pose, { look, set });
}

function render() {
  const dpr = Number($('dpr').value) || 1;
  const view = $('view').value;
  const isSingle = qs.has('len') || qs.has('pitch') || qs.has('yaw');
  const W = isSingle ? 820 : view === 'sheet' ? (6 * 150 + 60 + 8) * ($('ground').value === 'both' ? 2 : 1) : view === 'sizes' ? 760 : view === 'shadow' ? 820 : 820;
  const H = isSingle ? 700 : view === 'sheet' ? 9 * 104 + 24 : view === 'sizes' ? 1000 : view === 'shadow' ? 400 : 780;
  cv.width = W * dpr;
  cv.height = H * dpr;
  cv.style.width = `${W}px`;
  cv.style.height = `${H}px`;
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#111';
  g.fillRect(0, 0, W, H);
  const roll = Number($('roll').value);
  if (isSingle) single(g, W, H);
  else if (view === 'sizes') sizes(g, W, H, roll);
  else if (view === 'shadow') shadowView(g, W, H, roll);
  else if (view === 'spin') spin(g, W, H, roll);
  else sheet(g, W, H, roll);
}

for (const id of ['view', 'ground', 'dpr', 'roll']) $(id).addEventListener('input', render);
render();
void DART_STYLES;
