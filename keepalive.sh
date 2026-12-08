#!/usr/bin/env bash
# Keeps the HUD bridge running and the Portal connected.
# The HUD reaches this machine over Tailscale first; the adb tunnel is kept
# as a fallback when USB is connected.
# Installed as a launchd agent (see install-keepalive.sh) so it heals itself
# after reconnects and reboots. Safe to run by hand at any time.
set -u

ROOT="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-8080}"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

# optional local secrets (API keys for the other machines)
if [ -f "$ROOT/bridge/.env" ]; then
  set -a
  . "$ROOT/bridge/.env"
  set +a
fi

# 1. bridge
if ! curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
  if [ -f "$ROOT/bridge/server.js" ]; then
    ( cd "$ROOT/bridge" && PORT="$PORT" nohup node server.js >>/tmp/hermes-hud.log 2>&1 & )
  fi
fi

# 2. device link
if adb get-state >/dev/null 2>&1; then
  if ! adb reverse --list 2>/dev/null | grep -q "tcp:$PORT tcp:$PORT"; then
    adb reverse "tcp:$PORT" "tcp:$PORT" >/dev/null 2>&1
  fi
  if [ -z "$(adb shell pidof dev.hermes.hud 2>/dev/null | tr -d '\r')" ]; then
    adb shell am start -n dev.hermes.hud/.MainActivity >/dev/null 2>&1
  fi
fi
