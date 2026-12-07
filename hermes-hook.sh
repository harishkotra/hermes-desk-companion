#!/usr/bin/env bash
# Send an event to the Hermes HUD bridge.
#
#   hermes-hook.sh job.started  '{"task":"fix login bug"}'
#   hermes-hook.sh tool.call    '{"tool":"edit_file","detail":"src/auth.rs"}'
#   hermes-hook.sh job.finished '{"tokens":1284,"cost":0.02,"files":3}'
#   hermes-hook.sh job.failed   '{"task":"flaky test"}'
#   hermes-hook.sh note         '{"text":"deploying…"}'
#
# Wire it into Hermes however your agent exposes lifecycle hooks.
set -euo pipefail

BRIDGE="${HERMES_BRIDGE:-http://127.0.0.1:8080}"
type="${1:-note}"
shift || true
payload="${1:-{\}}"

body=$(
  node -e '
    const [t, p] = process.argv.slice(1);
    let o = {};
    try { o = JSON.parse(p); } catch {}
    o.type = t;
    process.stdout.write(JSON.stringify(o));
  ' "$type" "$payload"
)

curl -fsS -X POST -H 'content-type: application/json' --data "$body" "$BRIDGE/event" >/dev/null
