#!/usr/bin/env node
'use strict';

// Hermes office peer - a tiny, dependency-free agent endpoint you can run on
// any machine that has ~/.hermes. It serves the local agent roster as JSON so
// the office on another machine can show this one as its own room.
//
//   curl -fsS http://<office-host>:8080/peer.js -o peer.js
//   SITE_NAME=m1-mac-mini node peer.js            # http://0.0.0.0:8091/agents
//
// Env: PORT (8091), HERMES_HOME, SITE_NAME, SITE_ID, SITE_COLOR, SITE_KIND,
//      PEER_TOKEN (require Authorization: Bearer <token>).
//
// Works with Node >= 22 (node:sqlite) and falls back to the sqlite3 CLI on
// older Node versions.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

let DatabaseSync = null;
try {
  DatabaseSync = require('node:sqlite').DatabaseSync;
} catch {
  /* older node - use the sqlite3 CLI */
}

const HOME = process.env.HERMES_HOME || path.join(process.env.HOME, '.hermes');
const STATE_DB = path.join(HOME, 'state.db');
const PORT = Number(process.env.PORT || 8091);
const NAME = process.env.SITE_NAME || os.hostname().replace(/\.local$/, '');
const ID = process.env.SITE_ID || NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const COLOR = process.env.SITE_COLOR || '#ffb454';
const KIND = process.env.SITE_KIND || 'remote';
const TOKEN = process.env.PEER_TOKEN || '';
const LIMIT = 12;
const WINDOW = 7 * 86400;

function query(sql) {
  if (DatabaseSync) {
    const db = new DatabaseSync(STATE_DB, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 400');
      return db.prepare(sql).all();
    } finally {
      db.close();
    }
  }
  const out = execFileSync('sqlite3', ['-json', STATE_DB, sql], { encoding: 'utf8' });
  return out.trim() ? JSON.parse(out) : [];
}

function gateway() {
  const out = { running: false, platforms: [] };
  try {
    const st = JSON.parse(fs.readFileSync(path.join(HOME, 'gateway_state.json'), 'utf8'));
    const pid = Number(JSON.parse(fs.readFileSync(path.join(HOME, 'gateway.pid'), 'utf8')).pid);
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      alive = false;
    }
    out.running = alive && st.gateway_state === 'running';
    out.platforms = Object.entries(st.platforms || {})
      .filter(([, v]) => v && v.state === 'connected')
      .map(([k]) => k);
  } catch {
    /* no gateway on this machine */
  }
  return out;
}

function agents() {
  const now = Math.floor(Date.now() / 1000);
  let rows = [];
  try {
    rows = query(
      `select id, title, last_activity_description, source, model, parent_session_id,
              started_at, last_activity_at, message_count, tool_call_count,
              input_tokens, output_tokens
         from sessions
        where ended_at is null
          and coalesce(last_activity_at, started_at) > ${now - WINDOW}
        order by coalesce(last_activity_at, started_at) desc
        limit 150`
    );
  } catch {
    return [];
  }

  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const name = String(r.title || r.last_activity_description || '').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const last = r.last_activity_at || r.started_at;
    out.push({
      id: r.id,
      name,
      kind: r.parent_session_id ? 'subagent' : 'session',
      parentId: r.parent_session_id || null,
      state: now - last < 180 ? 'working' : now - last < 3600 ? 'idle' : 'away',
      model: r.model || '',
      source: r.source || '',
      task: r.last_activity_description || '',
      tokens: (r.input_tokens || 0) + (r.output_tokens || 0),
      tools: r.tool_call_count || 0,
      messages: r.message_count || 0,
      startedAt: r.started_at * 1000,
      lastActivity: last * 1000,
    });
    if (out.length >= LIMIT) break;
  }

  const gw = gateway();
  if (gw.running) {
    out.unshift({
      id: 'gateway',
      name: 'Hermes',
      kind: 'gateway',
      parentId: null,
      state: 'idle',
      model: '',
      source: 'gateway',
      task: gw.platforms.length ? 'gateway · ' + gw.platforms.join(', ') : 'gateway online',
      tokens: 0,
      tools: 0,
      messages: 0,
      startedAt: Date.now(),
      lastActivity: Date.now(),
    });
  }
  return out;
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer((req, res) => {
  if (TOKEN && req.headers.authorization !== 'Bearer ' + TOKEN) return json(res, 401, { error: 'unauthorized' });
  const p = (req.url || '/').split('?')[0];
  if (p === '/agents') {
    return json(res, 200, {
      site: { id: ID, name: NAME, color: COLOR, kind: KIND },
      agents: agents().map((a) => ({ ...a, runtime: { id: 'hermes', name: 'Hermes', color: '#5ef2c4' } })),
      updatedAt: Date.now(),
    });
  }
  if (p === '/health') return json(res, 200, { ok: true, site: NAME, agents: agents().length });
  json(res, 404, { error: 'not found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[hermes-peer] ${NAME} (${ID}) on http://0.0.0.0:${PORT}/agents  hermes=${HOME}`);
});
