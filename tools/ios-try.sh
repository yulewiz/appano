#!/bin/sh
# Starts one or more Appano.app on a new iPhone and a new iPad with the newest iOS simulators, and says which stay open.
#   sh tools/ios-try.sh <folder for pictures and reports> <name>=<Appano.app> [<name>=<Appano.app> …]
# The last one named has to stay open everywhere. Nothing waits for ever: every step has its seconds.
OUT="$1"; shift; BAD=0; mkdir -p "$OUT"
R="$HOME/Library/Logs/DiagnosticReports"
within() { perl -e 'alarm shift; exec @ARGV' "$@"; }
say() { echo "$(date +%H:%M:%S) $*" | tee -a "$OUT/result.txt"; }
open_now() { within 30 xcrun simctl spawn "$ID" launchctl list 2>/dev/null | grep -q '^[0-9].*app.appano'; }
for RT in $(xcrun simctl list runtimes | grep -o 'com.apple.CoreSimulator.SimRuntime.iOS-27-[0-9]*' | sort -u -r | head -2); do
  for KIND in "iPhone 18 Pro" "iPad (A16)"; do
    NAME="$(echo "${RT##*.}-$KIND" | tr -c 'A-Za-z0-9\n-' '_')"
    ID=$(xcrun simctl create "try-$NAME" "$KIND" "$RT" 2>/dev/null) || { say "$NAME: no such simulator"; continue; }
    say "$NAME: starts"
    within 420 xcrun simctl bootstatus "$ID" -b > /dev/null || { say "$NAME: did not start in time"; xcrun simctl delete "$ID"; continue; }
    for ONE in "$@"; do
      WHICH="${ONE%%=*}"; rm -f "$R"/Appano-*.ips; STATE="stays open"
      within 90 xcrun simctl install "$ID" "${ONE#*=}" || STATE="could not be installed"
      for TURN in 1 2; do
        within 60 xcrun simctl launch --terminate-running-process "$ID" app.appano > "$OUT/$NAME-$WHICH-launch.txt" 2>&1
        sleep 15
        open_now || STATE="CRASHED at start $TURN"
        [ "$TURN" = 1 ] && within 30 xcrun simctl io "$ID" screenshot "$OUT/$NAME-$WHICH.png" > /dev/null 2>&1
      done
      # Away and back again.
      within 60 xcrun simctl launch "$ID" com.apple.Preferences > /dev/null 2>&1; sleep 3
      within 60 xcrun simctl launch "$ID" app.appano > /dev/null 2>&1; sleep 5
      [ "$STATE" != "stays open" ] || open_now || STATE="CRASHED on the way back"
      for F in "$R"/Appano-*.ips; do [ -e "$F" ] && cp "$F" "$OUT/$NAME-$WHICH-$(basename "$F")"; done
      say "$NAME $WHICH: $STATE"
      LAST="$STATE"
      within 60 xcrun simctl uninstall "$ID" app.appano
    done
    [ "$LAST" = "stays open" ] || BAD=1
    within 60 xcrun simctl shutdown "$ID"; within 60 xcrun simctl delete "$ID"
  done
done
exit $BAD
