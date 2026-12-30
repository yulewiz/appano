#!/bin/sh
# Turns the program from GitHub (Actions, Mac) into the one for the Mac App Store and sends it to App Store Connect. It never publishes anything.
#   sh tools/mac-store.sh try Appano.zip      only for this computer: the same limits as in the store, signed by nobody
#   APPLE_TEAM=… ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=/path/AuthKey.p8 sh tools/mac-store.sh upload Appano.zip
set -e
ZIP="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
cd "$(dirname "$0")/.."
OUT="$PWD/src-tauri/target/mac-store"; A="$OUT/Appano.xcarchive"; APP="$A/Products/Applications/Appano.app"; E="$PWD/src-tauri/store/mac.entitlements"
rm -rf "$OUT"; mkdir -p "$A/Products/Applications"; ditto -x -k "$ZIP" "$A/Products/Applications"
# The store knows Appano by one name on every device. The number of the build is the one of the iPhone.
V=$(node -p "require('./package.json').version"); N=$(sed -n 's/^ *CFBundleVersion: *"\{0,1\}\([0-9]*\).*/\1/p' src-tauri/gen/apple/project.yml | head -1)
P="$APP/Contents/Info.plist"; put() { /usr/libexec/PlistBuddy -c "Delete :$1" "$P" 2>/dev/null || true; /usr/libexec/PlistBuddy -c "Add :$1 $2 $3" "$P"; }
put CFBundleIdentifier string app.appano; put CFBundleShortVersionString string "$V"; put CFBundleVersion string "$N"; put ITSAppUsesNonExemptEncryption bool false
xattr -cr "$APP"
if [ "$1" = try ]; then codesign --force --options runtime --entitlements "$E" --sign - "$APP"; codesign --verify --strict "$APP"; echo "$APP"; exit 0; fi
# Xcode signs again on the way out, it takes the permissions from here.
codesign --force --options runtime --entitlements "$E" --sign - "$APP"
cat > "$A/Info.plist" <<X
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>ApplicationProperties</key><dict><key>ApplicationPath</key><string>Applications/Appano.app</string><key>Architectures</key><array><string>arm64</string><string>x86_64</string></array><key>CFBundleIdentifier</key><string>app.appano</string><key>CFBundleShortVersionString</key><string>$V</string><key>CFBundleVersion</key><string>$N</string><key>Team</key><string>$APPLE_TEAM</string></dict><key>ArchiveVersion</key><integer>2</integer><key>CreationDate</key><date>$(date -u +%Y-%m-%dT%H:%M:%SZ)</date><key>Name</key><string>Appano</string><key>SchemeName</key><string>Appano</string></dict></plist>
X
cat > "$OUT/options.plist" <<X
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>destination</key><string>upload</string><key>teamID</key><string>$APPLE_TEAM</string><key>signingStyle</key><string>automatic</string><key>manageAppVersionAndBuildNumber</key><false/></dict></plist>
X
xcodebuild -exportArchive -archivePath "$A" -exportOptionsPlist "$OUT/options.plist" -exportPath "$OUT/export" -allowProvisioningUpdates -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" -authenticationKeyPath "$ASC_KEY_PATH"
