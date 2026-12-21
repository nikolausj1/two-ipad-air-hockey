// Checks that the copy of Air Hockey's engine inside Rec Room matches the standalone game's files.
// Run: node tools/airhockey-core-check.mjs   (exit 1 if any file differs or is missing)
//
// A file is either byte-identical to the standalone's, or it carries a declared patch:
// public/recroom/games/airhockey/core/patches/<file>.patch, a unified diff (diff -u) with '#'
// lines at the top saying what it changes and why. For a patched file the standalone's file with
// the patch applied must equal the Rec Room copy byte for byte, so any change the patch does not
// declare (or a standalone change the patch no longer fits) fails the check.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const core = join(root, 'recroom', 'games', 'airhockey', 'core');
const FILES = ['sim.js', 'bot.js', 'fx.js', 'twists-view.js', 'view.js', 'audio.js'];

/**
 * Applies a unified diff to `text`, strictly: every hunk must sit at the line its header names and
 * every context and removed line must match exactly. Throws on anything else.
 */
function applyPatch(text, patch) {
  const src = text.split('\n');
  const out = [];
  const lines = patch.split('\n');
  let at = 0; // next source line (0-based) not yet copied
  let i = 0;
  let hunks = 0;
  while (i < lines.length && !lines[i].startsWith('@@')) {
    const l = lines[i];
    if (l !== '' && !l.startsWith('#') && !l.startsWith('--- ') && !l.startsWith('+++ ')) {
      throw new Error(`unexpected line ${i + 1} before the first hunk`);
    }
    i++;
  }
  while (i < lines.length) {
    const l = lines[i];
    if (l === '' && i === lines.length - 1) break; // the file's final newline
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (!h) throw new Error(`line ${i + 1}: expected a hunk header`);
    const start = Number(h[1]) - (h[2] === '0' ? 0 : 1);
    if (start < at) throw new Error(`hunk at line ${h[1]} overlaps the one before`);
    while (at < start) out.push(src[at++]);
    hunks++;
    i++;
    while (i < lines.length && !lines[i].startsWith('@@')) {
      const d = lines[i];
      if (d === '' && i === lines.length - 1) break;
      const tag = d[0];
      const body = d.slice(1);
      if (tag === ' ' || tag === '-') {
        if (src[at] !== body) throw new Error(`hunk at line ${h[1]}: source line ${at + 1} does not match`);
        if (tag === ' ') out.push(body);
        at++;
      } else if (tag === '+') {
        out.push(body);
      } else if (d.startsWith('\\')) {
        /* "\ No newline at end of file": both files here end in one */
      } else {
        throw new Error(`line ${i + 1}: not a diff line`);
      }
      i++;
    }
  }
  if (!hunks) throw new Error('no hunks');
  while (at < src.length) out.push(src[at++]);
  return out.join('\n');
}

let bad = 0;
for (const f of FILES) {
  const a = join(root, f);
  const b = join(core, f);
  const p = join(core, 'patches', `${f}.patch`);
  if (!existsSync(a) || !existsSync(b)) {
    console.log(`MISSING ${f}${existsSync(a) ? '' : ' (standalone)'}${existsSync(b) ? '' : ' (core copy)'}`);
    bad++;
  } else if (existsSync(p)) {
    let want = null;
    try {
      want = applyPatch(readFileSync(a, 'utf8'), readFileSync(p, 'utf8'));
    } catch (e) {
      console.log(`BADPATCH ${f}: ${e.message}`);
      bad++;
      continue;
    }
    if (want === readFileSync(b, 'utf8')) {
      console.log(`patched ${f} (as declared in core/patches/${f}.patch)`);
    } else {
      console.log(`DIFFERS ${f} (beyond its declared patch)`);
      bad++;
    }
  } else if (readFileSync(a).equals(readFileSync(b))) {
    console.log(`same    ${f}`);
  } else {
    console.log(`DIFFERS ${f}`);
    bad++;
  }
}
process.exit(bad ? 1 : 0);
