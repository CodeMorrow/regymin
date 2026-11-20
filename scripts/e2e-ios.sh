#!/usr/bin/env bash
# Builds the app for the iOS simulator and runs the Maestro smoke test against it.
# Run by hand (`npm run e2e:ios`); it is not part of CI or jest. Needs Xcode and the Maestro CLI
# from mobile.dev (docs.maestro.dev; the Homebrew cask named maestro is a different app).
#
# Why xcodebuild and not `expo run:ios`: the app declares Sign in with Apple, and Expo then insists on a
# code-signing certificate even for the simulator. A simulator build does not need one, so it is switched off.
# A Release build bundles the JavaScript, so no Metro server is needed.
set -euo pipefail
cd "$(dirname "$0")/.."

command -v maestro >/dev/null || { echo "Maestro CLI is not installed: see https://docs.maestro.dev" >&2; exit 1; }

SIM_NAME="${E2E_SIMULATOR:-iPhone 17 Pro}"
UDID=$(xcrun simctl list devices available | { grep -F "    $SIM_NAME (" || true; } | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/')
[ -n "$UDID" ] || { echo "No simulator named '$SIM_NAME'; set E2E_SIMULATOR" >&2; exit 1; }

# ios/ is generated and gitignored. Regenerate it when it is missing or older than the lockfile or app.json,
# so a native-package bump is built with its new pods rather than the old ones.
if [ ! -d ios/Regymin.xcworkspace ] || [ package-lock.json -nt ios/Podfile.lock ] || [ app.json -nt ios/Podfile.lock ]; then
  npx expo prebuild --platform ios
fi

xcodebuild -workspace ios/Regymin.xcworkspace -scheme Regymin -configuration Release \
  -destination "id=$UDID" -derivedDataPath ios/build CODE_SIGNING_ALLOWED=NO build -quiet

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl install "$UDID" ios/build/Build/Products/Release-iphonesimulator/Regymin.app
maestro --udid "$UDID" test .maestro/smoke.yml
