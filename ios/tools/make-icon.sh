#!/bin/sh
# Renders the app's 1024 x 1024 icon from the game's lockup art, then flattens it to opaque RGB
# (the App Store refuses an icon with an alpha channel). Needs rsvg-convert (brew install librsvg).
set -e
IOS="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$IOS/../public/recroom/icons/src/lockup.svg"
OUT="$IOS/Assets.xcassets/AppIcon.appiconset/icon-1024.png"
T="$(mktemp -d)"
rsvg-convert -w 1024 -h 1024 "$SRC" -o "$T/rgba.png"
cat > "$T/flatten.swift" <<'SWIFT'
import Foundation
import CoreGraphics
import ImageIO

let args = CommandLine.arguments
let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil)!
let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
let context = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
context.draw(image, in: CGRect(x: 0, y: 0, width: 1024, height: 1024))
let destination = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[2]) as CFURL, "public.png" as CFString, 1, nil)!
CGImageDestinationAddImage(destination, context.makeImage()!, nil)
exit(CGImageDestinationFinalize(destination) ? 0 : 1)
SWIFT
swiftc "$T/flatten.swift" -o "$T/flatten"
"$T/flatten" "$T/rgba.png" "$OUT"
rm -rf "$T"
echo "wrote $OUT"
