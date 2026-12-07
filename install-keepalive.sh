#!/usr/bin/env bash
# Installs keepalive.sh as a launchd agent so the HUD stays connected
# automatically (at login and every 15 seconds afterwards).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
LABEL="dev.hermes.hud.keepalive"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

chmod +x "$ROOT/keepalive.sh"
mkdir -p "$HOME/Library/LaunchAgents"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$ROOT/keepalive.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>/tmp/hermes-hud-keepalive.log</string>
  <key>StandardErrorPath</key><string>/tmp/hermes-hud-keepalive.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"

echo "installed $LABEL -> $PLIST"
echo "remove with: launchctl bootout gui/$(id -u)/$LABEL && rm $PLIST"
