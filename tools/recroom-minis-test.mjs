// Checks the miniature models of public/recroom/dev/concepts-2/minis/models/ without a browser
// (docs/rec-room/CONTRACT-minis.md section 5). Each model is built with { noTextures: true }.
//   node tools/recroom-minis-test.mjs [id ...]      exits 1 when a model fails
// A model whose file does not exist yet is skipped. The room's own foosball table (menu/foosball-mini.js)
// is checked the same way.

import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public/recroom/dev/concepts-2/minis/models');
const ALL = ['shuffleboard', 'darts', 'bowling', 'cornhole', 'alley', 'hoops', 'foosball'];
const ELSEWHERE = { foosball: join(dirname(fileURLToPath(import.meta.url)), '..', 'public/recroom/menu/foosball-mini.js') };
const ids = process.argv.length > 2 ? process.argv.slice(2) : ALL;
const MAX_TRIS = 60000, MAX_PARTS = 40, TIMES = 20, EPS = 1e-3;

const identity = () => { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };

// pose(t) the way core does: nodes reset to identity, then written by the model
function makePoser(model) {
  const nodes = new Map();
  const touched = new Set();
  const out = {
    node: (n) => { if (!nodes.has(n)) nodes.set(n, identity()); return nodes.get(n); },
    glow: () => {},
    touch: (p) => touched.add(p),
  };
  for (const p of model.parts) if (p.node) out.node(p.node);
  return {
    nodes,
    at(t) {
      for (const m of nodes.values()) m.set(identity());
      model.pose(t, out);
    },
  };
}

function transform(m, p, i, o) {
  const x = p[i], y = p[i + 1], z = p[i + 2];
  o[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  o[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  o[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
}

async function check(id) {
  const errs = [], warns = [];
  const file = ELSEWHERE[id] || join(ROOT, id + '.js');
  if (!existsSync(file)) return { skipped: true };
  const t0 = performance.now();
  let model;
  try {
    const mod = await import(pathToFileURL(file).href);
    const t1 = performance.now();
    model = mod.build({ noTextures: true });
    const ms = performance.now() - t1;
    if (ms > 300) warns.push(`build took ${ms.toFixed(0)} ms (budget 300)`);
  } catch (e) {
    return { errs: ['import or build failed: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)], warns };
  }
  const bad = (msg) => { if (errs.length < 12) errs.push(msg); };

  if (model.id !== id) bad(`id is "${model.id}", expected "${id}"`);
  const finite = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
  if (!model.bounds || !finite(model.bounds.min) || !finite(model.bounds.max)) return { errs: ['bounds missing or not finite'], warns };
  const { min, max } = model.bounds;
  if (!(model.loop > 0)) bad('loop must be > 0');
  if (!(model.rest >= 0 && model.rest <= model.loop)) bad('rest must be within [0, loop]');
  if (typeof model.pose !== 'function') bad('pose is not a function');
  if (!model.materials || typeof model.materials !== 'object') return { errs: [...errs, 'no materials'], warns };
  if (!Array.isArray(model.parts) || !model.parts.length) return { errs: [...errs, 'no parts'], warns };

  // frames inside the bounds
  for (const name of ['whole', 'play']) {
    const f = model.frames && model.frames[name];
    if (!f) { bad(`frames.${name} missing`); continue; }
    if (!finite(f.target) || !(f.radius > 0) || !Number.isFinite(f.yaw) || !Number.isFinite(f.pitch)) { bad(`frames.${name} has bad numbers`); continue; }
    for (let a = 0; a < 3; a++) if (f.target[a] < min[a] - EPS || f.target[a] > max[a] + EPS) bad(`frames.${name}.target[${a}] = ${f.target[a].toFixed(3)} is outside the bounds`);
  }

  // geometry
  let tris = 0;
  model.parts.forEach((p, i) => {
    const g = p.geometry, where = `part ${i} (${p.material}${p.node ? ' / ' + p.node : ''})`;
    if (!model.materials[p.material]) bad(`${where}: material "${p.material}" does not exist`);
    if (!g || !g.position || !g.index) { bad(`${where}: geometry lacks position or index`); return; }
    const nv = g.position.length / 3;
    if (g.normal && g.normal.length !== g.position.length) bad(`${where}: normal length differs from position`);
    if (g.uv && g.uv.length !== nv * 2) bad(`${where}: uv length is not 2 per vertex`);
    if (!(g.index instanceof Uint16Array || g.index instanceof Uint32Array)) bad(`${where}: index is not Uint16Array or Uint32Array`);
    if (g.index.length % 3) bad(`${where}: index length is not a multiple of 3`);
    for (const key of ['position', 'normal', 'uv']) {
      const a = g[key];
      if (a) for (let k = 0; k < a.length; k++) if (!Number.isFinite(a[k])) { bad(`${where}: ${key}[${k}] is not finite`); break; }
    }
    for (let k = 0; k < g.index.length; k++) if (g.index[k] >= nv) { bad(`${where}: index ${g.index[k]} out of range (${nv} vertices)`); break; }
    tris += g.index.length / 3;
  });
  // shared geometry objects are shared on the GPU, but each part still draws its triangles
  if (tris > MAX_TRIS) bad(`${tris} triangles (budget ${MAX_TRIS})`);
  if (model.parts.length > MAX_PARTS) bad(`${model.parts.length} parts (budget ${MAX_PARTS} draw calls)`);
  for (const [name, m] of Object.entries(model.materials)) {
    if (m.map && !(m.map.width <= 1024 && m.map.height <= 1024)) bad(`material ${name}: map larger than 1024`);
  }

  // every vertex inside the bounds at TIMES loop times; nodes finite
  const poser = makePoser(model);
  const v = [0, 0, 0];
  let worst = 0;
  const snapshots = [];
  const sample = (t) => {
    poser.at(t);
    const out = [];
    for (const m of poser.nodes.values()) for (let k = 0; k < 16; k++) if (!Number.isFinite(m[k])) { bad(`pose(${t.toFixed(2)}): node matrix has a non-finite value`); return null; }
    model.parts.forEach((p) => {
      const m = p.node ? poser.nodes.get(p.node) : identity();
      const P = p.geometry.position;
      const step = Math.max(3, Math.floor(P.length / 3 / 400) * 3);   // up to ~400 vertices a part
      for (let i = 0; i < P.length; i += step) {
        transform(m, P, i, v);
        out.push(v[0], v[1], v[2]);
        for (let a = 0; a < 3; a++) {
          const d = Math.max(min[a] - v[a], v[a] - max[a]);
          if (d > worst) worst = d;
        }
      }
    });
    return out;
  };
  if (typeof model.pose === 'function') {
    const t0s = [];
    for (let k = 0; k < TIMES; k++) {
      const t = (model.loop * k) / TIMES;
      try { const s = sample(t); if (k === 0) snapshots.push(s); t0s.push(t); } catch (e) { bad(`pose(${t.toFixed(2)}) threw: ${e.message}`); break; }
    }
    try { sample(model.rest); } catch (e) { bad(`pose(rest) threw: ${e.message}`); }
    if (worst > EPS) bad(`vertices leave the bounds by up to ${(worst * 1000).toFixed(1)} mm`);
    // pose(0) equals pose(loop)
    try {
      const a = snapshots[0], b = sample(model.loop);
      if (a && b) {
        let d = 0;
        for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
        if (d > EPS) bad(`pose(0) and pose(loop) differ by ${(d * 1000).toFixed(1)} mm`);
      }
    } catch (e) { bad(`pose(loop) threw: ${e.message}`); }
  }
  return { errs, warns, info: `${model.parts.length} parts, ${tris} tris, ${Object.keys(model.materials).length} materials, loop ${model.loop}s, ${(performance.now() - t0).toFixed(0)} ms` };
}

let failed = 0;
for (const id of ids) {
  const r = await check(id);
  if (r.skipped) { console.log(`skip  ${id} (no file yet)`); continue; }
  if (r.errs.length) { failed++; console.log(`FAIL  ${id}`); for (const e of r.errs) console.log('      ' + e); }
  else console.log(`ok    ${id}  ${r.info || ''}`);
  for (const w of r.warns || []) console.log(`      warn: ${w}`);
}
process.exit(failed ? 1 : 0);
