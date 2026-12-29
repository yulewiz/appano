#!/bin/sh
# Signs the program from GitHub (Actions, Mac), has it checked by Apple and packs the disk image people download.
#   APPANO_MAC_KEY=/path/mac.properties ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=/path/AuthKey.p8 sh tools/mac-release.sh Appano.zip
# mac.properties holds KEYCHAIN and KEYCHAIN_PASS of a keychain with a Developer ID certificate. Nothing of it is printed.
set -e
ZIP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/.."
. "$APPANO_MAC_KEY"
OUT="$PWD/src-tauri/target/mac"; APP="$OUT/dmg/Appano.app"; V=$(node -p "require('./package.json').version"); DMG="$OUT/Appano-$V-mac.dmg"
rm -rf "$OUT"; mkdir -p "$OUT/dmg"; ditto -x -k "$ZIP" "$OUT/dmg"
# codesign looks for Apple's middle certificate in the list of keychains, so ours is in it while this runs.
OLD=$(security list-keychains -d user | sed 's/^ *"//; s/"$//'); back() { printf '%s\n' "$OLD" | tr '\n' '\0' | xargs -0 security list-keychains -d user -s; }
trap back EXIT
printf '%s\n%s\n' "$OLD" "$KEYCHAIN" | tr '\n' '\0' | xargs -0 security list-keychains -d user -s
security unlock-keychain -p "$KEYCHAIN_PASS" "$KEYCHAIN"
ID=$(security find-identity -v -p codesigning "$KEYCHAIN" | sed -n 's/^ *1) \([0-9A-F]*\).*/\1/p')
ask() { xcrun notarytool submit "$1" --key "$ASC_KEY_PATH" --key-id "$ASC_KEY_ID" --issuer "$ASC_ISSUER_ID" --wait --timeout 20m | grep -E "^ *(id|status):" | tail -2; }
codesign --force --options runtime --timestamp --sign "$ID" --keychain "$KEYCHAIN" "$APP"
codesign --verify --deep --strict "$APP"
ditto -c -k --keepParent "$APP" "$OUT/check.zip"; ask "$OUT/check.zip"; xcrun stapler staple -q "$APP"
# Tauri's own script lays out the window: a road from Appano to the Applications folder. Any earlier `tauri build --bundles dmg` left it here.
bash src-tauri/target/release/bundle/dmg/bundle_dmg.sh --volname Appano --background src-tauri/dmg/background.tiff --window-size 660 432 --icon-size 112 \
  --icon Appano.app 180 189 --hide-extension Appano.app --app-drop-link 480 189 "$DMG" "$OUT/dmg" >/dev/null 2>&1
codesign --force --timestamp --sign "$ID" --keychain "$KEYCHAIN" "$DMG"
ask "$DMG"; xcrun stapler staple -q "$DMG"
spctl -a -vv -t open --context context:primary-signature "$DMG" 2>&1 | sed 's/(.*)//'
shasum -a 256 "$DMG" | awk '{print $1}'; echo "$DMG"
