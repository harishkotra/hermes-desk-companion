# HERMES // desk companion

A live, always-on HUD for the Hermes AI agent, running on a Meta Portal 10-inch smart display. It turns a dead smart display into a desk companion: a pixel portrait of me that reacts to what the agent is doing, a dashboard built from the real data Hermes stores in `~/.hermes`, a virtual office where recent conversations walk around, and a small synthesized meme-sound soundboard.

![The HUD running on a Meta Portal](docs/screenshot.png)

---

## What it does

- **Real status, not a fake badge** – `WORKING` (an agent session is active), `ONLINE` (gateway up, idle) or `OFFLINE` (gateway down).
- **Lifetime stats** – sessions, tokens, tool calls and active days, with a streak and a 14-day sparkline.
- **Today** – sessions, tokens, tool calls and messages, plus an activity chart by hour.
- **Models & tools** – lifetime token share per model and the most-used tools.
- **Recent work** – the actual most recent Hermes sessions (Slack threads, subagents, CLI), with duration and tokens, plus the kanban queue size.
- **A living character** – my pixel portrait, animated at the pixel level: hair sways, it bounces while working, hops and fires confetti when a job completes, frowns with a tear when the connection drops, and sleeps after a while.
- **Sound** – synthesized desi meme stingers: auto-rickshaw horn on job start, tabla on tool calls, dhol + shehnai + temple bell on completion, sad wah-wah on failure, telephone "trring" when the bridge disconnects. Mutable from the header.

No cloud, no accounts, no subscriptions: everything runs on your own machine and talks to your own device.

---

## Virtual office

`/office/` is a second view of the same data, built for ambient presence: a Gather-style top-down office where every recent Hermes conversation is a little person walking around.

![The virtual office on the Portal](docs/office.png)

![The m1-mac-mini room](docs/office-m1.png)

- **One character per conversation** – recent sessions are deduped by title and capped at 12 per machine, plus the gateway itself as “Hermes”. Subagents get a `↳` prefix.
- **A room per machine** – agents arrive tagged with their site; each machine gets its own room, palette and tab with a live count (`m4-mac-mini`, `m1-mac-mini`, `cloud`…). Swipe left/right on the room or tap a tab to switch, and the rooms auto-rotate every 25 seconds when left alone.
- **Every runtime is a character** – Claude Code, OpenCode and Pi join Hermes in the room (each machine can run several), each with its own hat and a coloured stripe on its name tag.
- **They live in the room** – agents wander, sit at desks to work, lounge on the sofa, grab coffee, stand by the plants and the whiteboard. Working agents glow mint and keep their current task in a speech bubble.
- **Tap an agent** – a card shows its model, source, tokens, tool calls and when it was last seen.
- **Same stream, no extra dependencies** – one canvas fed by the same `/events` SSE payload; no sprites, no fonts, no npm packages. The HUD links to the office and the office links back to the HUD.

The office is deliberately minimal so it can be tuned once it is on the Portal: room layout, palette and agent behaviour all live in `office/app.js`.

### Multiple machines

The bridge on the Portal’s host aggregates the other Hermes machines over Tailscale/LAN. There are two ways to expose a machine.

**1. Hermes API server (preferred).** The gateway already runs one at `127.0.0.1:8642` – OpenAI-compatible plus `GET /api/sessions`, protected by `API_SERVER_KEY`. It only listens on localhost by default, so on that machine add this to `~/.hermes/config.yaml` and restart the gateway:

```yaml
platforms:
  api_server:
    enabled: true
    extra:
      host: 0.0.0.0
      port: 8642
```

(or set `API_SERVER_HOST=0.0.0.0`). Make sure the port is reachable – on a cloud host that usually means a firewall/security-group rule. Then put the keys in `bridge/.env` on the office host:

```sh
M1_API_SERVER_KEY=…
CLOUD_API_SERVER_KEY=…
```

`bridge/sources.json` already points each machine at `http://<host>:8642/api/sessions` and reads those variables (restart the bridge after changing them).

**2. peer.js (any machine).** If you would rather not expose the gateway, run the tiny peer instead:

```sh
# on the other machine (needs Node + ~/.hermes)
curl -fsS http://100.77.188.3:8080/peer.js -o peer.js
SITE_NAME=m1-mac-mini node peer.js          # serves http://0.0.0.0:8091/agents
```

and point the peer entry at it:

```json
{ "id": "m1", "name": "m1-mac-mini", "url": "http://100.127.40.40:8091", "kind": "remote" }
```

A peer with an empty `url` is shown as a dimmed room waiting for an endpoint; an unreachable peer is shown as offline. `peer.js` accepts `PORT`, `SITE_NAME`, `SITE_ID`, `SITE_COLOR`, `SITE_KIND`, `HERMES_HOME` and `PEER_TOKEN` (bearer auth).

### Every agent on the machine

The office also reads the other agent runtimes installed on the same machine, so a room is a cross-section of the whole AI stack, not just Hermes:

| Runtime | Source | What is read |
| --- | --- | --- |
| Claude Code | `~/.claude/projects/**/*.jsonl` | model, project, tool names, timestamps, token counts, subagent sidechains |
| OpenCode | `~/.local/share/opencode/opencode.db` | title, model, directory, token counts, timestamps |
| Pi | `~/.pi/agent/sessions/**/*.jsonl` | model changes, token usage, timestamps |
| Orca | `orca agent list --json` | workspace, underlying agent, kind, state, timestamps |

Each runtime gets its own look in the room – a hat and a coloured stripe on the name tag (Claude: beret, OpenCode: visor, Pi: propeller cap, Hermes: antenna, Orca: dorsal fin) – and remote machines can contribute their own runtimes through `/agents`.

Adapters are small: put a file in `bridge/agents/` exporting `{ runtime, agents() }` and register it in `bridge/agents/index.js`. They must read metadata only (names, models, tool names, timestamps, token counts), never message bodies, and cap how many characters they contribute.

---

## Architecture

```mermaid
flowchart LR
  subgraph HOST["Mac mini · host"]
    dothermes[("~/.hermes")]
    bridge["Bridge · Node.js :8080"]
    keepalive["keepalive.sh · launchd"]
    dothermes -->|read-only SQLite| bridge
    keepalive -->|restart if unhealthy| bridge
  end
  hooks["Agent hooks · hermes-hook.sh"] -->|POST /event| bridge
  subgraph DEVICE["Meta Portal · Android 10"]
    hud["Hermes HUD · WebView kiosk"]
  end
  bridge -->|SSE /events| hud
  hud -->|HTTP| bridge
  keepalive -.->|adb reverse fallback| hud
```

| Component | Responsibility |
| --- | --- |
| `bridge/hermes.js` | Reads `~/.hermes` (SQLite + gateway state) and builds a snapshot |
| `bridge/server.js` | Serves the HUD and the office, merges live hook events, streams state over SSE, exposes the event API |
| `bridge/sources.js` | Polls the other machines and caches their agent rosters |
| `bridge/agents/` | Adapters for the other local runtimes (Claude Code, OpenCode, Pi) |
| `bridge/peer.js` | Standalone agent endpoint to run on another Hermes machine |
| `hud/` | The interface: dashboard, canvas character, chart, sound engine |
| `office/` | The virtual office: room, agent characters, canvas engine |
| `app/` | Native Android kiosk app (WebView, fullscreen, home screen, endpoint probing) |
| `hermes-hook.sh` | Publishes lifecycle events from the agent to the bridge |
| `ship.sh` / `unship.sh` | Deploy / revert on the device |
| `keepalive.sh` + `install-keepalive.sh` | Self-healing background agent (bridge + device link) |

### Event flow

```mermaid
sequenceDiagram
  participant H as Hermes
  participant B as Bridge
  participant D as Portal HUD
  H->>B: POST /event {type:"job.started", task:"fix login"}
  B->>D: SSE snapshot (status: working)
  D->>D: character types · tabla tick
  H->>B: POST /event {type:"job.finished", tokens:1284}
  B->>D: SSE snapshot (status: done)
  D->>D: celebration · dhol + shehnai + bell
  B->>D: SSE snapshot every 3 s (DB stats refresh)
```

---

## Where the data comes from

The bridge never writes to Hermes. It opens these files **read-only**:

| Source | Data |
| --- | --- |
| `~/.hermes/state.db` | `sessions` (counts, tokens, models, titles, timings), `messages` (tool calls) |
| `~/.hermes/kanban.db` | task queue counts |
| `~/.hermes/gateway_state.json` + `gateway.pid` | whether the gateway is running, connected platforms |

`node:sqlite` is built into Node, so there are no npm dependencies at all:

```js
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(path.join(HOME, 'state.db'), { readOnly: true });
db.exec('PRAGMA busy_timeout = 400');

const lifetime = db.prepare(`
  select count(*) sessions,
         coalesce(sum(input_tokens), 0) input,
         coalesce(sum(output_tokens), 0) output,
         count(distinct date(started_at, 'unixepoch', 'localtime')) days
    from sessions`).get();
```

Expensive aggregates are cached for 15–30 s; the active session and gateway status refresh every 3 s. Status is derived like this:

```js
let status = gateway.running ? 'online' : 'offline';
if (active && Date.now() / 1000 - active.lastActivity < 180) status = 'working';
```

Set `HERMES_HOME` to point at a different Hermes installation.

---

## The character

The portrait (`hud/hk-pixels.png`, 1229×1280, transparent) is processed as actual pixels at display resolution (79×82):

1. Downscale once into an offscreen canvas and grab the `ImageData`.
2. Analyze it: skin columns (where the face starts), hair pixels (dark pixels above the skin line), the mouth bounding box (from the teeth pixels) and the average skin/hair colors.
3. Every frame, copy the base pixels and:
   - **sway the hair** by reverse-sampling shifted x positions, only inside the hair mask (glasses and beard stay put),
   - **repaint the mouth** for the sad/sleep expressions,
   - **drop a tear** when the bridge is offline.
4. Draw the result into the low-res framebuffer with a bob/jump/tilt/shake transform, then blit it to the screen with nearest-neighbour scaling.

```js
const dx = Math.round(amp * Math.sin(t / speed + y * 0.16 + x * 0.05));
const sx = x - dx;
if (sx >= 0 && sx < W && this.hairMask[y * W + sx]) {
  copy(this.base, i, this.base, (y * W + sx) * 4); // shift hair texture, leave silhouette
}
```

States: `idle`, `working`, `celebrate`, `error`, `offline`, `sleep`.

---

## The sound engine

All audio is synthesized with the WebAudio API – no sample files:

| Instrument | Synthesis |
| --- | --- |
| Tabla | sine with a fast pitch drop + band-passed noise |
| Dhol | low sine drop + noise burst |
| Shehnai | sawtooth with vibrato through a low-pass |
| Temple bell | three inharmonic sine partials |
| Auto-rickshaw horn | two square-wave beeps |
| Telephone "trring" | repeated high sine pings |
| Sad trombone | descending sawtooth with vibrato |

```js
shehnai(freq, delay = 0) {
  this.tone({ freq, dur: 0.3, type: 'sawtooth', gain: 0.045,
              delay, vibrato: 6, vibratoRate: 7, filter: 2600 });
}
```

Sound is muted/unmuted with the ♪ button (persisted in `localStorage`). In the kiosk app, audio is allowed without a tap; in a normal browser it unlocks on the first tap.

---

## Repository layout

```
.
├── app/                  native Android kiosk app
│   ├── AndroidManifest.xml
│   ├── build.sh          aapt2 + javac + d8 + zipalign + apksigner
│   ├── res/drawable/     launcher icon
│   ├── keystore/         local signing key (gitignored)
│   └── src/dev/hermes/hud/
│       ├── MainActivity.java
│       └── BootReceiver.java
├── bridge/
│   ├── server.js         HTTP + SSE + event API
│   ├── hermes.js         ~/.hermes snapshot
│   ├── sources.js        peers, rooms, polling
│   ├── sources.json      which machines to show
│   ├── agents/           adapters: claude, opencode, pi
│   └── peer.js           tiny agent endpoint for other machines
├── hud/
│   ├── index.html
│   ├── style.css
│   ├── app.js            dashboard, character, sound engine
│   └── hk-pixels.png
├── office/
│   ├── index.html
│   ├── style.css
│   └── app.js            room, agents, pathfinding, canvas engine
├── docs/                 blog, social copy, screenshots
├── hermes-hook.sh
├── ship.sh / unship.sh
├── keepalive.sh / install-keepalive.sh
└── README.md
```

---

## Technologies

| Layer | Stack |
| --- | --- |
| Bridge | Node.js 26, `node:sqlite`, `http` – zero dependencies |
| Transport | HTTP + Server-Sent Events (SSE) |
| HUD | HTML, CSS, vanilla JS, Canvas 2D, WebAudio |
| Device app | Java, Android 10 (SDK 29), WebView kiosk |
| Build | `aapt2`, `javac`, `d8`, `zipalign`, `apksigner` (no Gradle) |
| Networking | Tailscale, `adb reverse` fallback |
| Ops | adb, launchd |

---

## Quick start

Prerequisites: macOS with Node 22+, the Android SDK (`ANDROID_SDK_ROOT` or `/opt/homebrew/share/android-commandlinetools`), `adb`, and a Meta Portal (or any Android device) connected over USB.

```sh
# 1. build + install the kiosk app, start the bridge, make it the home screen
./ship.sh

# 2. optional: keep it alive forever (launchd agent, every 15 s)
./install-keepalive.sh

# 3. undo everything on the device
./unship.sh
```

Options: `PORT=9000 ./ship.sh`, `NO_HOME=1 ./ship.sh` (don't set it as home).

The device reaches the bridge either over **Tailscale** (preferred, if signed in on the device) or over the USB cable via `adb reverse`. The app probes both and switches automatically.

---

## Feeding real events

Wire `hermes-hook.sh` into whatever lifecycle hooks your agent exposes:

```sh
./hermes-hook.sh job.started  '{"task":"fix login bug"}'
./hermes-hook.sh tool.call    '{"tool":"edit_file","detail":"src/auth.rs"}'
./hermes-hook.sh job.finished '{"tokens":1284,"cost":0.02,"files":3}'
./hermes-hook.sh job.failed   '{"task":"flaky test"}'
./hermes-hook.sh note         '{"text":"deploying…"}'
```

Or post raw JSON:

```sh
curl -X POST http://127.0.0.1:8080/event \
  -H 'content-type: application/json' \
  -d '{"type":"job.started","task":"reconcile ledger entries"}'
```

| type | fields |
| --- | --- |
| `job.started` | `task` (or `title`), `model` |
| `tool.call` | `tool`, `detail` |
| `job.finished` / `job.failed` | `tokens`, `cost`, `durationMs`, `files`, `tests`, `task` |
| `note` | `text` |

---

## Bridge API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/` | the HUD |
| GET | `/office/` | the virtual office |
| GET | `/events` | SSE stream of the merged state |
| GET | `/agents` | local agent roster (the peer endpoint) |
| GET | `/peer.js` | the standalone peer script, ready to copy to another machine |
| GET | `/snapshot` (`/state`) | current state as JSON |
| POST | `/event` | send an event |
| POST | `/reset` | clear live hook events |
| GET | `/health` | uptime and connected HUDs |

The SSE payload is the complete state, so a client can (re)connect at any time and render immediately:

```js
function broadcast() {
  const payload = `data: ${JSON.stringify(merged())}\n\n`;
  for (const res of clients) res.write(payload);
}
```

---

## Building the APK

```sh
./app/build.sh   # -> app/build/hermes-hud.apk
```

It uses the plain SDK toolchain, no Gradle:

1. `aapt2 compile` + `aapt2 link` for resources and the manifest
2. `javac` against `android.jar`
3. `d8` for dexing
4. `zipalign` + `apksigner` with the key in `app/keystore/`

The signing key is intentionally outside `app/build/` so rebuilds stay installable over each other. **Never commit it.**

---

## Configuration

| Setting | Where | Default |
| --- | --- | --- |
| Bridge port | `PORT` env | `8080` |
| Peer port | `PORT` env when running `peer.js` | `8091` |
| Machines in the office | `OFFICE_SOURCES` env or `bridge/sources.json` | local only |
| Hermes home | `HERMES_HOME` env | `~/.hermes` |
| Home screen | `NO_HOME=1 ./ship.sh` | enabled |
| Portal URL | `URLS` in `MainActivity.java` | Tailscale → LAN → USB |

The kiosk tries, in order: this machine's Tailscale address (`http://100.77.188.3:8080/office/`), its LAN address (`http://192.168.68.50:8080/office/`), then the USB tunnel (`http://127.0.0.1:8080/office/`). If a Tailscale or LAN address changes, update `URLS` and rebuild.

---

## Troubleshooting

- **Blank screen** – the app cycles endpoints; check that the bridge answers with `curl http://127.0.0.1:8080/health`, then check the device with `adb reverse --list`.
- **Device not updating** – the SSE stream reconnects automatically; the character shows a sad face while it is down.
- **Screen asleep** – `adb shell svc power stayon true` and increase the screen timeout (ship.sh does this).
- **Debug the WebView** – remote debugging is enabled:
  ```sh
  PID=$(adb shell pidof dev.hermes.hud)
  adb forward tcp:9222 localabstract:webview_devtools_remote_$PID
  # then open chrome://inspect or connect over CDP
  ```
- **Reinstall fails with signature mismatch** – you rebuilt with a different key; `adb uninstall dev.hermes.hud` once.
- **Tailscale not connected** – open the Tailscale app on the device, sign in, enable the VPN.

---

## Fork & contribute

1. Fork the repo and clone it.
2. `./ship.sh` to get it running (or just `cd bridge && node server.js` and open `http://localhost:8080` in a browser – the HUD is fully responsive to any screen).
3. Make your change, re-run, watch the device.

Good places to start:

- `hud/app.js` – rendering, animations, sounds
- `office/app.js` – the virtual office: room, characters, pathfinding
- `bridge/hermes.js` – what is read from `~/.hermes`
- `bridge/agents/` – adapters for the other agent runtimes
- `bridge/server.js` – event API and SSE
- `app/` – the Android shell

### Feature ideas

- **More visualizations**: weekly heatmap, cost per day, top projects by repo path, tool-call latency, kanban board view.
- **More characters/expressions**: sprite packs, mood that decays over time, "boss mode" headphones during long jobs.
- **More event sources**: MQTT, a `hermes-hook` installed as a native Hermes plugin, GitHub Actions webhooks, cron jobs.
- **Cross-room visits**: agents walk from one machine's room to another when they work on the same project, plus a shared meeting room.
- **Agent families**: draw subagent trees explicitly – children spawn beside the parent and split off when the parent delegates.
- **Runtime scoreboard**: a wall board per room with counts, tokens and "currently working" per runtime.
- **Control, not just display**: tap to approve/deny a pending tool call, pause/resume a job, or send a prompt to an agent through its API server.
- **Replay**: scrub through today's sessions and watch the office rewind.
- **Multi-device**: several Portals subscribed to the same bridge (the API already supports N clients).
- **Better networking**: mDNS discovery of the bridge, configurable endpoints from the device UI.
- **Themes**: light mode, amber CRT, e-ink style, seasonal palettes, day/night lighting.
- **Voice**: use the Portal mic to talk to an agent, and the speaker for TTS replies.
- **Packaging**: prebuilt APK releases via CI, a Homebrew formula for the bridge, a Docker image.
- **Testing**: unit tests for the bridge snapshot, the agent adapters and the event reducer.

PRs are welcome – keep changes small, match the existing style (no build step for the HUD, no npm dependencies for the bridge), and include a screenshot or a short clip for UI changes.

---

<div align="center">

Built by <a href="https://harishkotra.me">Harish Kotra</a> · <a href="https://dailybuild.xyz">Checkout my other builds</a>

</div>