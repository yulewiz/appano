#!/bin/sh
# Starts an Appano.app on a new iPhone and a new iPad of every iOS 27 simulator there is, and says which of them stay open.
#   sh tools/ios-try.sh <Appano.app> <folder for the pictures and reports>
APP="$1"; OUT="$2"; BAD=0; mkdir -p "$OUT"
R="$HOME/Library/Logs/DiagnosticReports"
for RT in $(xcrun simctl list runtimes | grep -o 'com.apple.CoreSimulator.SimRuntime.iOS-27-[0-9]*' | sort -u); do
  for KIND in "iPhone 18 Pro" "iPad (A16)"; do
    NAME="$(echo "${RT##*.}-$KIND" | tr -c 'A-Za-z0-9\n-' '_')"
    ID=$(xcrun simctl create "try-$NAME" "$KIND" "$RT" 2>/dev/null) || { echo "$NAME: no such simulator"; continue; }
    xcrun simctl bootstatus "$ID" -b > /dev/null
    rm -f "$R"/Appano-*.ips
    xcrun simctl install "$ID" "$APP"
    STATE="stays open"
    for TURN in 1 2; do
      xcrun simctl launch --terminate-running-process "$ID" app.appano > "$OUT/$NAME-launch.txt" 2>&1
      sleep 12
      xcrun simctl spawn "$ID" launchctl list | grep -q '^[0-9].*app.appano' || STATE="CRASHED at start $TURN"
      [ "$TURN" = 1 ] && xcrun simctl io "$ID" screenshot "$OUT/$NAME.png" > /dev/null 2>&1
    done
    # Away and back again.
    xcrun simctl launch "$ID" com.apple.Preferences > /dev/null 2>&1; sleep 3
    xcrun simctl launch "$ID" app.appano > /dev/null 2>&1; sleep 4
    xcrun simctl spawn "$ID" launchctl list | grep -q '^[0-9].*app.appano' || { [ "$STATE" = "stays open" ] && STATE="CRASHED on the way back"; }
    sleep 2; for F in "$R"/Appano-*.ips; do [ -e "$F" ] && cp "$F" "$OUT/$NAME-$(basename "$F")"; done
    xcrun simctl spawn "$ID" log show --last 2m --style compact --predicate 'process == "Appano" AND (messageType == fault OR eventMessage CONTAINS "life cycle" OR eventMessage CONTAINS "lifecycle will")' > "$OUT/$NAME-log.txt" 2>/dev/null
    echo "$NAME: $STATE" | tee -a "$OUT/result.txt"
    [ "$STATE" = "stays open" ] || BAD=1
    xcrun simctl shutdown "$ID"; xcrun simctl delete "$ID"
  done
done
exit $BAD
