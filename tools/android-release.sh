#!/bin/sh
# Signs the package and the bundle from GitHub (Actions, Android). The key stays on this computer.
#   APPANO_ANDROID_KEY=/path/android.properties sh tools/android-release.sh <folder with the unsigned .apk and .aab> <where to>
# android.properties holds storeFile, storePassword and keyAlias. Nothing of it is printed.
set -e
cd "$(dirname "$0")/.."
. tools/android-env.sh
get() { sed -n "s/^$1 *= *//p" "$APPANO_ANDROID_KEY"; }
export STORE_PASS="$(get storePassword)"; STORE="$(get storeFile)"; ALIAS="$(get keyAlias)"; B=$(ls -d "$ANDROID_HOME"/build-tools/* | tail -1); V=$(node -p "require('./package.json').version")
mkdir -p "$2"; APK="$2/Appano-$V-android.apk"; AAB="$2/Appano-$V-android.aab"
"$B/zipalign" -f -P 16 4 "$(find "$1" -name '*.apk' | head -1)" "$APK"
"$B/apksigner" sign --ks "$STORE" --ks-key-alias "$ALIAS" --ks-pass env:STORE_PASS "$APK"
"$B/apksigner" verify "$APK"
cp "$(find "$1" -name '*.aab' | head -1)" "$AAB"
jarsigner -keystore "$STORE" -storepass:env STORE_PASS "$AAB" "$ALIAS" >/dev/null
jarsigner -verify "$AAB" | head -1
shasum -a 256 "$APK" "$AAB" | awk '{print $1}'
