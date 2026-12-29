#!/bin/sh
# Builds Appano for the iPhone, signs it and sends it to TestFlight. It never publishes anything in the store.
#   APPLE_TEAM=… ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=/path/AuthKey.p8 sh tools/ios-release.sh [archive|upload]
set -e
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH" IPHONEOS_DEPLOYMENT_TARGET=17.5
. tools/paths.sh
G=src-tauri/gen/apple; A="$PWD/src-tauri/target/ios/Appano.xcarchive"
KEY="-allowProvisioningUpdates -authenticationKeyID $ASC_KEY_ID -authenticationKeyIssuerID $ASC_ISSUER_ID"
if [ "$1" != upload ]; then
  npm run -s build
  cargo build --release --manifest-path src-tauri/Cargo.toml --lib --target aarch64-apple-ios --features tauri/custom-protocol
  mkdir -p $G/Externals/arm64/release
  cp src-tauri/target/aarch64-apple-ios/release/libappano_lib.a $G/Externals/arm64/release/libapp.a
  (cd $G && xcodegen generate --quiet --spec project.yml)
  xcodebuild -quiet archive -project $G/appano.xcodeproj -scheme appano_iOS -configuration release -destination 'generic/platform=iOS' -archivePath "$A" -derivedDataPath "$PWD/src-tauri/target/ios/derived" $KEY -authenticationKeyPath "$ASC_KEY_PATH" APPANO_PREBUILT=1 DEVELOPMENT_TEAM="$APPLE_TEAM" CODE_SIGN_STYLE=Automatic ARCHS=arm64
fi
[ "$1" = archive ] && exit 0
P="$PWD/src-tauri/target/ios/options.plist"
printf '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>destination</key><string>upload</string><key>teamID</key><string>%s</string><key>signingStyle</key><string>automatic</string><key>manageAppVersionAndBuildNumber</key><false/></dict></plist>' "$APPLE_TEAM" > "$P"
xcodebuild -exportArchive -archivePath "$A" -exportOptionsPlist "$P" -exportPath "$PWD/src-tauri/target/ios/export" $KEY -authenticationKeyPath "$ASC_KEY_PATH"
