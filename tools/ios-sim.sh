#!/bin/sh
# Builds Appano for the iPhone simulator without asking for the newest simulator system, which `tauri ios build` insists on.
#   sh tools/ios-sim.sh [release [trial]]  prints the path of the .app. release: built like the one for the store.
set -e
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH" IPHONEOS_DEPLOYMENT_TARGET=17.5
KIND="${1:-debug}"
npm run -s build >&2
cargo build $([ "$KIND" = release ] && echo --release) --manifest-path src-tauri/Cargo.toml --lib --target aarch64-apple-ios-sim --features tauri/custom-protocol${2:+,$2} >&2
# The assets folder is empty, so git does not bring it along.
mkdir -p src-tauri/gen/apple/Externals/arm64/$KIND src-tauri/gen/apple/assets
cp src-tauri/target/aarch64-apple-ios-sim/$KIND/libappano_lib.a src-tauri/gen/apple/Externals/arm64/$KIND/libapp.a
(cd src-tauri/gen/apple && xcodegen generate --quiet --spec project.yml)
OUT="$PWD/src-tauri/target/ios-sim"
# Signed on this computer only ("-"): without any signature the simulator has no keychain.
xcodebuild -quiet -project src-tauri/gen/apple/appano.xcodeproj -scheme appano_iOS -configuration $KIND -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$OUT" APPANO_PREBUILT=1 CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual ARCHS=arm64 build >&2
ls -d "$OUT"/Build/Products/$KIND-iphonesimulator/*.app
