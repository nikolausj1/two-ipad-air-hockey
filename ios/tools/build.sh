#!/bin/sh
# Usage: ios/tools/build.sh <catalyst|ios>
#   catalyst  Debug build for Mac Catalyst, signed to run on this Mac (ad hoc)
#   ios       Debug compile for any iOS device, unsigned (a compile check, not installable)
# Derived data stays outside the repo (override with RR_DD).
set -eu
case "${1:-}" in
  catalyst|ios) KIND="$1" ;;
  *) echo "usage: $0 <catalyst|ios>" >&2; exit 2 ;;
esac
IOS="$(cd "$(dirname "$0")/.." && pwd)"
DD="${RR_DD:-/tmp/recroom-A/dd}"

FREE_KB="$(df -k / | awk 'NR==2 {print $4}')"
FREE_GB="$(awk -v k="$FREE_KB" 'BEGIN {printf "%.1f", k / 1048576}')"
echo "free disk on /: $FREE_GB GB"
if [ "$FREE_KB" -lt 3145728 ]; then
  echo "refusing to build: under 3 GB free on / ($FREE_GB GB)" >&2
  exit 1
fi

cd "$IOS"
xattr -cr Sources Assets.xcassets 2>/dev/null || true
# The signing team lives in Local.xcconfig, which git ignores. An empty one is enough to build here.
[ -f Local.xcconfig ] || echo '// Not committed. Add: DEVELOPMENT_TEAM = <your Apple team id>' > Local.xcconfig
xcodegen generate --quiet

if [ "$KIND" = catalyst ]; then
  APP="$DD/Build/Products/Debug-maccatalyst/RecRoom.app"
  set -- -destination 'platform=macOS,variant=Mac Catalyst' \
    CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER=
else
  APP="$DD/Build/Products/Debug-iphoneos/RecRoom.app"
  set -- -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO
fi

# The web files are copied by a script Xcode cannot track, so the old product is removed first:
# that way it is always copied and signed afresh.
rm -rf "$APP"
xcodebuild -project RecRoom.xcodeproj -scheme RecRoom -configuration Debug \
  -derivedDataPath "$DD" -quiet "$@" build
[ -d "$APP" ] || { echo "no app at $APP" >&2; exit 1; }
echo "$APP"
