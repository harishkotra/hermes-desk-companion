'use strict';

// Orca agents: Orca is the worktree/terminal manager on this machine, so the
// roster comes from its CLI (`orca agent list --json`) rather than a file.
// The call is async and cached so the bridge event loop never blocks.
// Metadata only - workspace, underlying agent, kind, state, timestamps.

const { execFile } = require('child_process');
const { stateFor } = require('./util');

const BIN = process.env.ORCA_CLI_COMMAND || 'orca';
const TTL = 8000;
const LIMIT = 6;
const WINDOW = 7 * 86400 * 1000;
const runtime = { id: 'orca', name: 'Orca', color: '#b794f6' };

let cache = { at: 0, value: [] };
let refreshing = false;

function map(rows) {
  const cutoff = Date.now() - WINDOW;
  return rows
    .map((a) => {
      const last = Number(a.updatedAt) || 0;
      const raw = String(a.state || '').toLowerCase();
      const state =
        raw === 'working' || raw === 'running' || raw === 'busy'
          ? 'working'
          : raw === 'waiting' || raw === 'idle' || raw === 'needs_input'
            ? 'idle'
            : stateFor(last);
      const label = a.workspace || a.repo || 'orca';
      return {
        id: 'orca:' + (a.orcaSessionId || a.paneKey),
        name: label + (a.agent ? ' · ' + a.agent : ''),
        kind: 'session',
        parentId: null,
        state,
        model: a.agent || '',
        source: 'orca',
        task: ['orca', a.agent, a.kind, a.state].filter(Boolean).join(' · '),
        tokens: 0,
        tools: 0,
        messages: 0,
        startedAt: last,
        lastActivity: last,
      };
    })
    .filter((a) => a.lastActivity > cutoff)
    .sort((a, b) => b.lastActivity - a.lastActivity)
    .slice(0, LIMIT);
}

function refresh() {
  if (refreshing) return;
  refreshing = true;
  execFile(BIN, ['agent', 'list', '--json'], { timeout: 4000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
    refreshing = false;
    if (err || !stdout) return;
    try {
      const j = JSON.parse(stdout);
      const rows = (j.result && j.result.agents) || j.agents || [];
      cache = { at: Date.now(), value: map(rows) };
    } catch {
      /* keep the old cache */
    }
  });
}

function agents() {
  if (Date.now() - cache.at > TTL) refresh();
  return cache.value;
}

module.exports = { runtime, agents };
