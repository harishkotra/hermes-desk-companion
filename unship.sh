#!/usr/bin/env bash
# Undo what ship.sh changed on the Portal.
set -euo pipefail

PORT="${PORT:-8080}"

adb reverse --remove "tcp:$PORT" >/dev/null 2>&1 || true
adb shell am force-stop dev.hermes.hud || true
adb shell cmd package set-home-activity com.immortal.launcher/.HomeActivity >/dev/null 2>&1 \
  || adb shell pm set-home-activity com.immortal.launcher/.HomeActivity >/dev/null 2>&1 || true
adb shell svc power stayon false || true
adb shell settings put system screen_off_timeout 300000 || true

echo "device restored (launcher back, screen timeout 5m, stay-awake off)"
echo "the app is still installed - remove it with: adb uninstall dev.hermes.hud"
