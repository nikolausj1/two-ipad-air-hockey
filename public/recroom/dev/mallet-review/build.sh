#!/bin/sh
# Makes this folder publishable as one review page: a copy of the Air Hockey code the live stage
# needs (proto/, made here and never edited by hand) and the review board's styles.
# Run from anywhere. Hand-written here: index.html, stage.html, stage.js and img/.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
PUB="$HERE/../../.."
AH="games/airhockey"
rm -rf "$HERE/proto"
mkdir -p "$HERE/proto/recroom/$AH/core" "$HERE/proto/recroom/$AH/scenes"
# What stage.js imports, and what those import (the list is checked below).
for f in core/sim.js core/bot.js core/view.js core/fx.js core/twists-view.js; do
  cp "$PUB/recroom/$AH/$f" "$HERE/proto/recroom/$AH/$f"
done
cp "$PUB/recroom/$AH/scenes/"*.js "$HERE/proto/recroom/$AH/scenes/"
# The board's look is the mock review page's (dev/review/index.html), without its icon cards.
awk '/<style>/{f=1;next} /hs-css:start/{f=0} f' "$HERE/../review/index.html" > "$HERE/review.css"
# Every relative import under proto/ must be there.
node -e '
const fs=require("fs"),path=require("path");const seen=new Set();let bad=0;
function walk(f){f=path.resolve(f);if(seen.has(f))return;seen.add(f);if(!fs.existsSync(f)){console.error("missing "+f);bad=1;return;}
const s=fs.readFileSync(f,"utf8");const re=/(?:import|export)\s[^;]*?from\s*["\x27]([^"\x27]+)["\x27]|import\s*\(\s*["\x27]([^"\x27]+)["\x27]\s*\)|import\s*["\x27]([^"\x27]+)["\x27]/g;let m;
while((m=re.exec(s))){const r=m[1]||m[2]||m[3];if(r.startsWith("."))walk(path.join(path.dirname(f),r));}}
walk(process.argv[1]+"/stage.js");process.exit(bad);' "$HERE"
find "$HERE" -type f -not -name '.DS_Store' | wc -l
