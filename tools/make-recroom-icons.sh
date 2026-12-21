#!/bin/sh
# Renders Rec Room's app icon from one of the designs in
# public/recroom/icons/src/ (lockup, payout-star, puck, ticket, darts) into the PNGs the page and
# manifest use. Needs rsvg-convert (brew install librsvg).
# lockup is the live one: REC ROOM over the three stripes on bottle green (its letters are paths, so no font is needed).
# Usage: sh tools/make-recroom-icons.sh [lockup|payout-star|puck|ticket|darts]   (default: lockup)
set -e
DESIGN="${1:-lockup}"
DIR="$(cd "$(dirname "$0")/.." && pwd)/public/recroom/icons"
SRC="$DIR/src/$DESIGN.svg"
[ -f "$SRC" ] || { echo "no design $SRC" >&2; exit 1; }
cp "$SRC" "$DIR/icon.svg"
rsvg-convert -w 180 -h 180 "$SRC" -o "$DIR/apple-touch-icon.png"
rsvg-convert -w 192 -h 192 "$SRC" -o "$DIR/icon-192.png"
rsvg-convert -w 512 -h 512 "$SRC" -o "$DIR/icon-512.png"
rsvg-convert -w 32 -h 32 "$SRC" -o "$DIR/favicon-32.png"
echo "Rec Room icon: $DESIGN"
