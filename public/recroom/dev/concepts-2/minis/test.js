// The viewer for the miniatures (test.html). Every model as float and play at tile size; or
// ?game=alley&mode=play&light=arcade&size=600 for one large. `window.__minis` is the minis object.
// It also holds one built-in sample model, registered as "sample", written to the model format of
// docs/rec-room/CONTRACT-minis.md section 2: a lacquered table, a chrome ball that rolls across, a lamp.

import { createMinis, GAMES, LIGHTS } from './core.js';
import { mat4, roundedBoxGeometry, latheGeometry, transformGeometry, cylinderGeometry, canvas2d, fbm2 } from '../../../gl/kit.js';

// ---------------------------------------------------------------------------------------------
// The sample model

function sphere(r, seg = 40) {
  const prof = [];
  for (let i = 0; i <= 20; i++) { const a = (i / 20) * Math.PI; prof.push([r * Math.sin(a), -r * Math.cos(a)]); }
  return transformGeometry(latheGeometry(prof, seg), mat4.rotateX(-Math.PI / 2));
}

function upright(g, x, y, z) {   // kit lathes and cylinders stand on +z: stand them on +y
  return transformGeometry(g, mat4.mul(mat4.translate(x, y, z), mat4.rotateX(-Math.PI / 2)));
}

function woodCanvas() {
  if (typeof document === 'undefined') return null;
  const c = canvas2d(512, 256), g = c.getContext('2d');
  const img = g.createImageData(512, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 512; x++) {
      const warp = fbm2(x / 90, y / 40, 3, 3) * 6;
      const ring = Math.sin((y / 256 * 14 + warp) * Math.PI * 2) * 0.5 + 0.5;
      const fine = fbm2(x / 6, y / 1.6, 9, 3);
      const v = 0.72 + ring * 0.16 + fine * 0.12;
      const i = (y * 512 + x) * 4;
      img.data[i] = 255 * v; img.data[i + 1] = 255 * v * 0.96; img.data[i + 2] = 255 * v * 0.9; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function buildSample(opts = {}) {
  const TOP = 0.34, R = 0.05;
  const body = roundedBoxGeometry(0.9, TOP, 0.5, 0.02, 3);
  const bodyPlaced = transformGeometry(body, mat4.translate(0, TOP / 2, 0));
  const plinth = transformGeometry(roundedBoxGeometry(0.94, 0.02, 0.54, 0.008, 2), mat4.translate(0, 0.01, 0));
  const ball = sphere(R);
  const lampBase = upright(cylinderGeometry(0.03, 0.03, 20), 0.34, TOP, -0.14);
  const lampShade = transformGeometry(sphere(0.04), mat4.translate(0.34, TOP + 0.085, -0.14));
  const model = {
    id: 'sample',
    bounds: { min: [-0.47, 0, -0.27], max: [0.47, TOP + 0.13, 0.27] },
    frames: {
      whole: { target: [0, 0.2, 0], radius: 0.62, yaw: 0.55, pitch: 0.42 },
      play: { target: [0, 0.34, 0], radius: 0.46, yaw: 0.35, pitch: 0.38 },
    },
    materials: {
      lacquer: { color: [0.62, 0.27, 0.1], map: opts.noTextures ? null : woodCanvas(), repeat: true, rough: 0.5, coat: 1 },
      plinth: { color: [0.08, 0.07, 0.07], rough: 0.4 },
      chrome: { color: [0.95, 0.95, 0.97], metal: 1, rough: 0.05 },
      brass: { color: [0.85, 0.62, 0.25], metal: 1, rough: 0.3 },
      lamp: { color: [1, 0.8, 0.5], emissive: [4.5, 3.2, 1.6], rough: 0.4 },
    },
    parts: [
      { geometry: bodyPlaced, material: 'lacquer' },
      { geometry: plinth, material: 'plinth' },
      { geometry: ball, material: 'chrome', node: 'ball' },
      { geometry: lampBase, material: 'brass' },
      { geometry: lampShade, material: 'lamp' },
    ],
    loop: 4,
    rest: 1.7,
    pose(t, out) {
      const m = out.node('ball');
      const x = -0.37 + 0.74 * Math.min(1, t / 3.5);
      let k = 1;
      if (t > 3.5) k = Math.max(0, 1 - (t - 3.5) / 0.25);
      if (t > 3.75) k = Math.min(1, (t - 3.75) / 0.25);
      const rx = t > 3.75 ? -0.37 : x;
      mat4.rotateZ(-rx / R, m);
      for (let i = 0; i < 12; i++) m[i] *= k;
      m[12] = rx; m[13] = TOP + R * k; m[14] = 0.04;
      out.glow('lamp', 0.75 + 0.25 * Math.sin((t / 4) * Math.PI * 2));
    },
  };
  return model;
}

// ---------------------------------------------------------------------------------------------
// The page

const q = new URLSearchParams(location.search);
const minis = createMinis({ maxDpr: 2, motion: q.get('motion') || 'auto', syncStats: q.has('sync') });
const root = document.getElementById('root');
const statsEl = document.getElementById('stats');
const views = [];

function fail(msg) { root.textContent = msg; }

if (!minis) {
  fail('WebGL2 is not available here.');
} else {
  window.__minis = minis;
  window.__views = views;
  minis.register('sample', buildSample);
  const one = q.get('game');
  const ids = one ? [one] : [...GAMES, 'sample'];
  let light = q.get('light') || 'studio';

  function tile(parent, id, mode, size) {
    const wrap = document.createElement('div');
    wrap.className = 'tile';
    wrap.style.width = wrap.style.height = size + 'px';
    const canvas = document.createElement('canvas');
    wrap.appendChild(canvas);
    const label = document.createElement('i');
    label.textContent = mode;
    wrap.appendChild(label);
    parent.appendChild(wrap);
    const v = minis.view(canvas, { game: id, mode, light, phase: views.length * 0.7, drag: true });
    views.push(v);
    return wrap;
  }

  const cards = new Map();
  if (one) {
    const card = document.createElement('div');
    card.className = 'big';
    root.appendChild(card);
    tile(card, one, q.get('mode') || 'float', +q.get('size') || 600);
    cards.set(one, card);
  } else {
    const main = document.createElement('main');
    root.appendChild(main);
    for (const id of ids) {
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `<h2>${id}<span></span></h2><div class="pair"></div>`;
      main.appendChild(card);
      const pair = card.querySelector('.pair');
      tile(pair, id, 'float', 180);
      tile(pair, id, 'play', 180);
      cards.set(id, card);
    }
  }

  function note(id) {
    const card = cards.get(id);
    if (!card) return;
    const st = minis.status(id);
    const span = card.querySelector('h2 span');
    if (span) span.textContent = st;
    card.querySelectorAll('.missing').forEach((e) => e.remove());
    if (st === 'missing' || st === 'error') {
      for (const tileEl of card.querySelectorAll('.tile')) {
        const d = document.createElement('div');
        d.className = 'missing';
        d.textContent = st === 'missing' ? 'not built yet' : 'error: ' + minis.error(id);
        tileEl.appendChild(d);
      }
    }
  }

  const lightsEl = document.getElementById('lights');
  for (const name of Object.keys(LIGHTS)) {
    const b = document.createElement('button');
    b.textContent = name;
    b.className = name === light ? 'on' : '';
    b.onclick = () => {
      light = name;
      for (const v of views) v.set({ light: name });
      lightsEl.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    };
    lightsEl.appendChild(b);
  }
  const bgEl = document.getElementById('bgs');
  for (const name of ['page', 'white', 'dark', 'checker', 'magenta']) {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => {
      document.body.dataset.bg = name;
      bgEl.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    };
    if (name === 'page') b.className = 'on';
    bgEl.appendChild(b);
  }
  let paused = false;
  document.getElementById('pause').onclick = (e) => {
    paused = !paused;
    if (paused) minis.pause(); else minis.resume();
    e.target.classList.toggle('on', paused);
  };

  setInterval(() => {
    const s = minis.stats;
    statsEl.textContent = `${s.fps} fps  ${s.ms} ms  views ${s.views}  calls ${s.calls}  tris ${s.tris}`;
  }, 400);

  minis.load(['sample', ...ids.filter((i) => i !== 'sample')]).then(() => { for (const id of ids) note(id); });
  for (const id of ids) note(id);
}
