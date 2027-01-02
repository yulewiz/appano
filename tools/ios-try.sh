#!/bin/sh
# Starts one or more Appano.app on a new iPhone and a new iPad with the newest iOS simulator, and says which stay open.
#   sh tools/ios-try.sh <folder for pictures and reports> <name>=<Appano.app> [<name>=<Appano.app> …]
# The last one named has to stay open everywhere. Nothing waits for ever: every step has its seconds.
OUT="$1"; shift; BAD=0; mkdir -p "$OUT"
R="$HOME/Library/Logs/DiagnosticReports"
within() { perl -e 'alarm shift; exec @ARGV' "$@"; }
say() { echo "$(date +%H:%M:%S) $*" | tee -a "$OUT/result.txt"; }
open_now() { within 60 xcrun simctl spawn "$ID" launchctl list 2>/dev/null | grep -q '^[0-9].*app.appano'; }
for RT in $(xcrun simctl list runtimes | grep -o 'com.apple.CoreSimulator.SimRuntime.iOS-27-[0-9]*' | sort -u -r | head -1); do
  for KIND in "iPhone 18 Pro" "iPad (A16)"; do
    NAME="$(echo "${RT##*.}-$KIND" | tr -c 'A-Za-z0-9\n-' '_')"
    ID=$(xcrun simctl create "try-$NAME" "$KIND" "$RT" 2>/dev/null) || { say "$NAME: no such simulator"; continue; }
    say "$NAME: starts"
    within 420 xcrun simctl bootstatus "$ID" -b > /dev/null || { say "$NAME: did not start in time"; xcrun simctl delete "$ID"; continue; }
    # A new simulator is busy with itself for a while. Apple's own app first, so that a slow Mac is not taken for a crash.
    within 120 xcrun simctl launch "$ID" com.apple.Preferences > /dev/null 2>&1; sleep 60
    for ONE in "$@"; do
      WHICH="${ONE%%=*}"; STATE="stays open"; find "$R" "$HOME/Library/Developer/CoreSimulator/Devices/$ID/data/Library/Logs" -name 'Appano*.ips' -delete 2>/dev/null
      within 180 xcrun simctl install "$ID" "${ONE#*=}" || STATE="could not be installed"
      for TURN in 1 2 3; do
        within 150 xcrun simctl launch --terminate-running-process "$ID" app.appano > "$OUT/$NAME-$WHICH-launch$TURN.txt" 2>&1
        ALIVE=no; for WAIT in 1 2 3; do sleep 10; open_now && ALIVE=yes || ALIVE=no; done
        say "$NAME $WHICH start $TURN: $(grep -o 'app.appano: [0-9]*\|request to open.*' "$OUT/$NAME-$WHICH-launch$TURN.txt" | tail -1), alive after 30 s: $ALIVE"
        [ $ALIVE = yes ] || STATE="CRASHED at start $TURN"
        within 60 xcrun simctl io "$ID" screenshot "$OUT/$NAME-$WHICH-$TURN.png" > /dev/null 2>&1
      done
      # Away and back again.
      within 120 xcrun simctl launch "$ID" com.apple.Preferences > /dev/null 2>&1; sleep 5
      within 120 xcrun simctl launch "$ID" app.appano > /dev/null 2>&1; sleep 15
      [ "$STATE" != "stays open" ] || open_now || STATE="CRASHED on the way back"
      within 150 xcrun simctl spawn "$ID" log show --last 4m --style compact --predicate 'process == "Appano" AND (messageType == fault OR eventMessage CONTAINS[c] "life cycle" OR eventMessage CONTAINS[c] "terminating")' > "$OUT/$NAME-$WHICH-log.txt" 2>/dev/null
      find "$R" "$HOME/Library/Developer/CoreSimulator/Devices/$ID/data/Library/Logs" -name 'Appano*.ips' -exec sh -c 'cp "$1" "$2-$(basename "$1")"' _ {} "$OUT/$NAME-$WHICH" \; 2>/dev/null
      say "$NAME $WHICH: $STATE"
      LAST="$STATE"
      within 60 xcrun simctl uninstall "$ID" app.appano
    done
    [ "$LAST" = "stays open" ] || BAD=1
    within 60 xcrun simctl shutdown "$ID"; within 60 xcrun simctl delete "$ID"
  done
done
exit $BAD
