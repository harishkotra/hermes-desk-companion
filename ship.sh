#!/usr/bin/env bash
# Ship the Hermes HUD to the Portal over adb.
#
#   ./ship.sh              # build/install the native app, start the bridge, open it
#   PORT=9000 ./ship.sh    # different bridge port
#   NO_HOME=1 ./ship.sh    # don't make the HUD the default home screen
#
# Everything is reversible with ./unship.sh
set -euo pipefail

PORT="${PORT:-8080}"
ROOT="$(cd "$(dirname "$0")" && pwd)"
APK="$ROOT/app/build/hermes-hud.apk"

if ! adb get-state >/dev/null 2>&1; then
  echo "no adb device connected" >&2
  exit 1
fi

# 1. bridge
if ! curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
  ( cd "$ROOT/bridge" && PORT="$PORT" node server.js >/tmp/hermes-hud.log 2>&1 & )
  for _ in $(seq 1 40); do
    curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1 && break
    sleep 0.1
  done
  echo "bridge started on :$PORT (log /tmp/hermes-hud.log)"
else
  echo "bridge already running on :$PORT"
fi

# 2. let the device reach the host's localhost over the usb cable
adb reverse "tcp:$PORT" "tcp:$PORT" >/dev/null

# 3. native app
if [ ! -f "$APK" ]; then
  echo "building app…"
  "$ROOT/app/build.sh"
fi
adb install -r "$APK" >/dev/null
echo "app installed"

# 4. keep the display awake
adb shell svc power stayon true || true
adb shell settings put system screen_off_timeout 2147483647 || true

# 5. launch, and make it the home screen unless NO_HOME is set
adb shell am start -n dev.hermes.hud/.MainActivity >/dev/null
if [ "${NO_HOME:-0}" != "1" ]; then
  adb shell cmd package set-home-activity dev.hermes.hud/.MainActivity >/dev/null 2>&1 \
    || adb shell pm set-home-activity dev.hermes.hud/.MainActivity >/dev/null 2>&1 \
    || echo "could not set home activity (press Home once to choose it)"
  echo "HUD set as home screen"
fi

echo "HUD running on the Portal → http://127.0.0.1:$PORT"
