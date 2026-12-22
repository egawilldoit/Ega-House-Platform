#!/usr/bin/env bash
# Installs a release APK on the running emulator, opens it twice, and fails when
# the process dies. Logs go to $OUT_DIR so a crash is diagnosable from CI alone.
set -uo pipefail

APK="${1:?usage: android-launch-smoke.sh <apk>}"
OUT_DIR="${OUT_DIR:-smoke-output}"
PACKAGE=com.egahouse.mobile
mkdir -p "$OUT_DIR"

adb install -r "$APK" || exit 1
adb logcat -G 16M
adb logcat -c

status=0
for attempt in 1 2; do
  adb shell am force-stop "$PACKAGE"
  adb shell am start -W -n "$PACKAGE/.MainActivity"
  sleep 25
  if [[ -z "$(adb shell pidof "$PACKAGE" | tr -d '\r')" ]]; then
    echo "::error::The app is not running 25s after launch $attempt."
    status=1
  fi
  adb exec-out screencap -p > "$OUT_DIR/launch-$attempt.png"
done

adb logcat -d -v threadtime > "$OUT_DIR/logcat.txt"
adb logcat -d -b crash -v threadtime > "$OUT_DIR/crash.txt"
# The crash buffer also holds other apps, so match this package only.
if grep -qE "Process: $PACKAGE|>>> $PACKAGE" "$OUT_DIR/crash.txt"; then
  echo '::error::The app crashed during launch.'
  status=1
fi
if [[ $status -ne 0 ]]; then
  cat "$OUT_DIR/crash.txt"
  grep -E 'ReactNativeJS|AndroidRuntime|DEBUG  ' "$OUT_DIR/logcat.txt" | tail -150
fi
exit $status
