'use strict';

// OpenCode agents: read from the local OpenCode SQLite database
// (~/.local/share/opencode/opencode.db). Metadata only - title, model,
// directory, token counts, timestamps.
//
// Current OpenCode writes session_v2/session_message; older installs use
// session/message, so the adapter picks whichever exists.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { stateFor } = require('./util');

let DatabaseSync = null;
try {
  DatabaseSync = require('node:sqlite').DatabaseSync;
} catch {
  /* no sqlite in this node */
}

const DATA = process.env.OPENCODE_DATA || path.join(os.homedir(), '.local', 'share', 'opencode');
const DB = path.join(DATA, 'opencode.db');
const LIMIT = 5;
const WINDOW = 30 * 86400 * 1000;
const runtime = { id: 'opencode', name: 'OpenCode', color: '#8ab4ff' };

function modelName(raw) {
  if (!raw) return '';
  try {
    const m = JSON.parse(raw);
    return m.id || [m.providerID, m.id].filter(Boolean).join('/');
  } catch {
    return String(raw);
  }
}

function agents() {
  if (!DatabaseSync || !fs.existsSync(DB)) return [];
  let db;
  try {
    db = new DatabaseSync(DB, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 400');

    const tables = new Set(db.prepare("select name from sqlite_master where type='table'").all().map((r) => r.name));
    const S = tables.has('session_v2') ? 'session_v2' : 'session';
    const M = tables.has('session_message') ? 'session_message' : 'message';

    const rows = db
      .prepare(
        `select s.id, s.parent_id, s.title, s.directory, s.model, s.agent,
                s.tokens_input, s.tokens_output, s.time_created, s.time_updated,
                (select count(*) from ${M} m where m.session_id = s.id) msgs
           from ${S} s
          where s.time_updated > ?
          order by s.time_updated desc
          limit 60`
      )
      .all(Date.now() - WINDOW);

    // keep the room readable: the main workers first, one helper on top
    const mains = [];
    const subs = [];
    for (const r of rows) {
      if (r.parent_id) {
        if (subs.length < 1) subs.push(r);
      } else if (mains.length < LIMIT - 1) {
        mains.push(r);
      }
      if (mains.length >= LIMIT - 1 && subs.length >= 1) break;
    }

    return mains.concat(subs).slice(0, LIMIT).map((r) => {
      const model = modelName(r.model);
      const title = String(r.title || '').replace(/^New session - .*$/, '').trim();
      return {
        id: 'opencode:' + r.id,
        name: title || path.basename(r.directory || '') || 'opencode',
        kind: r.parent_id ? 'subagent' : 'session',
        parentId: r.parent_id ? 'opencode:' + r.parent_id : null,
        state: stateFor(r.time_updated),
        model,
        source: 'opencode',
        task: ['opencode', r.agent, model].filter(Boolean).join(' · '),
        tokens: (r.tokens_input || 0) + (r.tokens_output || 0),
        tools: 0,
        messages: r.msgs || 0,
        startedAt: r.time_created,
        lastActivity: r.time_updated,
      };
    });
  } catch {
    return [];
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        /* ignore */
      }
    }
  }
}

module.exports = { runtime, agents };
