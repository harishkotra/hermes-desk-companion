'use strict';

// Polls the other Hermes machines on the network and caches their agents.
// Each peer runs `bridge/peer.js` (or another bridge) exposing GET /agents.
// Config lives in sources.json (or OFFICE_SOURCES=/path/to/file.json):
//
// {
//   "self":  { "id": "m4", "name": "m4-mac-mini", "color": "#5ef2c4", "kind": "local" },
//   "peers": [
//     { "id": "m1", "name": "m1-mac-mini", "url": "http://100.127.40.40:8091", "kind": "remote" },
//     { "id": "cloud", "name": "cloud", "url": "https://…", "token": "…", "kind": "cloud" }
//   ]
// }
//
// Polling is async and cached, so the rest of the bridge stays synchronous.

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const FILE = process.env.OFFICE_SOURCES || path.join(__dirname, 'sources.json');
const POLL_MS = Number(process.env.OFFICE_POLL_MS || 5000);

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return {};
  }
}

// ${ENV_VAR} in sources.json keeps API keys out of the file.
function expand(v) {
  return String(v == null ? '' : v).replace(/\$\{([A-Za-z0-9_]+)\}/g, (m, k) => (process.env[k] != null ? process.env[k] : m));
}

const config = readConfig();

const self = {
  id: (config.self && config.self.id) || 'local',
  name: (config.self && config.self.name) || 'local',
  color: (config.self && config.self.color) || '#5ef2c4',
  kind: (config.self && config.self.kind) || 'local',
};

const peers = (config.peers || []).map((p, i) => ({
  id: p.id || 'peer' + i,
  name: p.name || p.id || 'peer ' + i,
  color: p.color || '#ffb454',
  colorSet: !!p.color,
  kind: p.kind || 'remote',
  url: expand(String(p.url || '')).replace(/\/+$/, ''),
  path: p.path || '/agents',
  token: expand(p.token || ''),
  insecure: !!p.insecure,
  limit: Number(p.limit || 12),
  agents: [],
  online: false,
  error: p.url ? 'waiting' : 'no endpoint',
  lastOk: 0,
}));

function getJson(url, token, insecure, redirects) {
  redirects = redirects == null ? 3 : redirects;
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      return reject(e);
    }
    const mod = u.protocol === 'https:' ? https : http;
    const headers = { accept: 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    const req = mod.get(u, { headers, rejectUnauthorized: !insecure }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        return getJson(next, token, insecure, redirects - 1).then(resolve, reject);
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        body += c;
        if (body.length > 262144) req.destroy(new Error('response too large'));
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error('bad json'));
        }
      });
    });
    req.setTimeout(2500, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

let polling = false;

function toMs(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

function stateFor(ms) {
  const age = (Date.now() - ms) / 1000;
  if (age < 180) return 'working';
  if (age < 3600) return 'idle';
  return 'away';
}

// Hermes gateway API server: GET /api/sessions -> { object, data: [session…] }
function fromHermesApi(rows, p) {
  const cutoff = Date.now() - 30 * 86400 * 1000;
  return rows
    .map((s) => {
      const last = toMs(s.last_active || s.started_at);
      return {
        id: 'hermes-api:' + s.id,
        name: s.title || (s.source ? s.source + ' agent' : 'hermes agent'),
        kind: s.parent_session_id || s.is_internal_child ? 'subagent' : 'session',
        parentId: s.parent_session_id || null,
        state: s.ended_at ? 'away' : stateFor(last),
        model: s.model || '',
        source: s.source || 'hermes',
        task: ['hermes', s.source, s.model].filter(Boolean).join(' · '),
        tokens: (s.input_tokens || 0) + (s.output_tokens || 0),
        tools: s.tool_call_count || 0,
        messages: s.message_count || 0,
        startedAt: toMs(s.started_at),
        lastActivity: last,
        runtime: { id: 'hermes', name: 'Hermes', color: '#5ef2c4' },
      };
    })
    .filter((a) => a.name && a.lastActivity > cutoff)
    .sort((a, b) => b.lastActivity - a.lastActivity)
    .slice(0, p.limit);
}

function normalize(data, p) {
  if (data && Array.isArray(data.agents)) return data.agents;
  const rows = data && (Array.isArray(data.data) ? data.data : Array.isArray(data.sessions) ? data.sessions : null);
  if (rows) return fromHermesApi(rows, p);
  return [];
}

async function poll() {
  if (polling) return;
  polling = true;
  await Promise.all(
    peers.map(async (p) => {
      if (!p.url) return;
      try {
        const data = await getJson(p.url + p.path, p.token, p.insecure);
        p.agents = normalize(data, p);
        p.online = true;
        p.error = null;
        p.lastOk = Date.now();
        if (data.site && data.site.name) p.name = data.site.name;
        if (!p.colorSet && data.site && data.site.color) p.color = data.site.color;
      } catch (e) {
        p.online = false;
        p.error = String((e && e.message) || e);
      }
    })
  );
  polling = false;
}

function sites() {
  return [self, ...peers].map((s) => ({
    id: s.id,
    name: s.name,
    color: s.color,
    kind: s.kind,
    online: s === self ? true : s.online,
    error: s === self ? null : s.error,
    lastOk: s === self ? Date.now() : s.lastOk,
  }));
}

function remoteAgents() {
  const out = [];
  for (const p of peers) {
    if (!p.online) continue;
    for (const a of p.agents) out.push({ ...a, site: p.id, siteName: p.name });
  }
  return out;
}

function start() {
  if (!peers.some((p) => p.url)) return;
  setTimeout(() => poll().catch(() => {}), 600).unref();
  setInterval(() => poll().catch(() => {}), POLL_MS).unref();
}

module.exports = { self, peers, sites, remoteAgents, poll, start, FILE };
