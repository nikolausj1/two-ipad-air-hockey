// Checks that the copy of Air Hockey's engine inside Rec Room matches the standalone game's files.
// Run: node tools/airhockey-core-check.mjs   (exit 1 if any file differs or is missing)
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FILES = ['sim.js', 'bot.js', 'fx.js', 'twists-view.js', 'view.js', 'audio.js'];

let bad = 0;
for (const f of FILES) {
  const a = join(root, f);
  const b = join(root, 'recroom', 'games', 'airhockey', 'core', f);
  if (!existsSync(a) || !existsSync(b)) {
    console.log(`MISSING ${f}${existsSync(a) ? '' : ' (standalone)'}${existsSync(b) ? '' : ' (core copy)'}`);
    bad++;
  } else if (readFileSync(a).equals(readFileSync(b))) {
    console.log(`same    ${f}`);
  } else {
    console.log(`DIFFERS ${f}`);
    bad++;
  }
}
process.exit(bad ? 1 : 0);
