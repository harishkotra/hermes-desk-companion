'use strict';

// Reads the Hermes home directory (~/.hermes) and turns it into the state the
// HUD renders: lifetime totals, today's activity, models, tools, recent
// sessions, the kanban queue and whether the gateway is up.

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const HOME = process.env.HERMES_HOME || path.join(process.env.HOME, '.hermes');
const STATE_DB = path.join(HOME, 'state.db');
const KANBAN_DB = path.join(HOME, 'kanban.db');
const GATEWAY_STATE = path.join(HOME, 'gateway_state.json');
const GATEWAY_PID = path.join(HOME, 'gateway.pid');

/* ---------- tiny TTL cache (the db is opened per snapshot) ---------- */

const cache = new Map();
function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

function openDb(file) {
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 400');
    return db;
  } catch {
    return null;
  }
}

const plain = (row) => (row ? { ...row } : null);

/* ---------- dates ---------- */

const localDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return localDay(new Date(y, m - 1, d + n));
}

function streaks(days) {
  const set = new Set(days);
  const today = localDay(new Date());
  let cursor = set.has(today) ? today : addDays(today, -1);
  let current = 0;
  while (set.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  let best = 0;
  let run = 0;
  let prev = null;
  for (const d of [...days].sort()) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return { current, best };
}

/* ---------- gateway ---------- */

function readGateway() {
  const out = { running: false, platforms: [] };
  try {
    const st = JSON.parse(fs.readFileSync(GATEWAY_STATE, 'utf8'));
    const pidFile = JSON.parse(fs.readFileSync(GATEWAY_PID, 'utf8'));
    const pid = Number(pidFile.pid);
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
    /* gateway not installed / not running */
  }
  return out;
}

/* ---------- kanban ---------- */

function readKanban() {
  const out = { ready: 0, done: 0, archived: 0, recentDone: [] };
  const db = openDb(KANBAN_DB);
  if (!db) return out;
  try {
    for (const row of db.prepare('select status, count(*) n from tasks group by status').all()) {
      out[row.status] = row.n;
    }
    out.recentDone = db
      .prepare('select title, completed_at from tasks where completed_at is not null order by completed_at desc limit 3')
      .all()
      .map((r) => ({ title: r.title, at: r.completed_at * 1000 }));
  } catch {
    /* ignore */
  } finally {
    db.close();
  }
  return out;
}

/* ---------- state.db ---------- */

function displayTitle(row) {
  if (row.title) return row.title;
  if (row.last_activity_description) return row.last_activity_description;
  if (row.cwd) return path.basename(row.cwd);
  return row.source || 'session';
}

function readState() {
  const out = {
    active: null,
    today: { sessions: 0, messages: 0, tools: 0, tokens: 0, cost: 0, hourly: Array(24).fill(0) },
    lifetime: null,
    daily: [],
    models: [],
    tools: [],
    recent: [],
  };
  const db = openDb(STATE_DB);
  if (!db) return out;

  try {
    const now = Math.floor(Date.now() / 1000);

    // currently open session, if any
    const a = plain(
      db
        .prepare(
          `select id, title, last_activity_description, source, model, started_at, last_activity_at,
                  message_count, tool_call_count, input_tokens, output_tokens
             from sessions where ended_at is null
            order by coalesce(last_activity_at, started_at) desc limit 1`
        )
        .get()
    );
    if (a) {
      const last = a.last_activity_at || a.started_at;
      out.active = {
        id: a.id,
        title: displayTitle(a),
        source: a.source,
        model: a.model,
        startedAt: a.started_at * 1000,
        lastActivity: last * 1000,
        messages: a.message_count || 0,
        tools: a.tool_call_count || 0,
        tokens: (a.input_tokens || 0) + (a.output_tokens || 0),
        fresh: now - last < 180,
      };
    }

    // today
    const t = plain(
      db
        .prepare(
          `select count(*) sessions, coalesce(sum(message_count),0) messages,
                  coalesce(sum(tool_call_count),0) tools,
                  coalesce(sum(input_tokens),0) + coalesce(sum(output_tokens),0) tokens,
                  coalesce(sum(actual_cost_usd), 0) + coalesce(sum(estimated_cost_usd), 0) cost
             from sessions
            where date(started_at,'unixepoch','localtime') = date('now','localtime')`
        )
        .get()
    );
    Object.assign(out.today, t || {});
    for (const row of db
      .prepare(
        `select cast(strftime('%H', started_at,'unixepoch','localtime') as integer) h, count(*) n
           from sessions
          where date(started_at,'unixepoch','localtime') = date('now','localtime')
          group by h`
      )
      .all()) {
      out.today.hourly[row.h] = row.n;
    }

    // lifetime
    out.lifetime = cached('lifetime', 15000, () => {
      const row = plain(
        db
          .prepare(
            `select count(*) sessions, coalesce(sum(message_count),0) messages,
                    coalesce(sum(tool_call_count),0) tools,
                    coalesce(sum(input_tokens),0) input, coalesce(sum(output_tokens),0) output,
                    coalesce(sum(cache_read_tokens),0) cacheRead,
                    coalesce(sum(actual_cost_usd), 0) + coalesce(sum(estimated_cost_usd), 0) cost,
                    count(distinct date(started_at,'unixepoch','localtime')) days,
                    min(started_at) first, max(started_at) last
               from sessions`
          )
          .get()
      );
      const days = db
        .prepare(`select distinct date(started_at,'unixepoch','localtime') d from sessions order by d`)
        .all()
        .map((r) => r.d);
      const st = streaks(days);
      return { ...row, first: row.first * 1000, last: row.last * 1000, streak: st.current, bestStreak: st.best };
    });

    // last 14 days
    out.daily = cached('daily', 15000, () =>
      db
        .prepare(
          `select date(started_at,'unixepoch','localtime') day, count(*) sessions,
                  coalesce(sum(input_tokens),0) + coalesce(sum(output_tokens),0) tokens
             from sessions group by day order by day desc limit 14`
        )
        .all()
        .map(plain)
        .reverse()
    );

    // models
    out.models = cached('models', 30000, () =>
      db
        .prepare(
          `select coalesce(model,'unknown') model, count(*) sessions,
                  coalesce(sum(input_tokens),0) + coalesce(sum(output_tokens),0) tokens
             from sessions group by model order by tokens desc limit 6`
        )
        .all()
        .map(plain)
    );

    // tools
    out.tools = cached('tools', 30000, () =>
      db
        .prepare(
          `select tool_name name, count(*) n from messages
            where tool_name is not null group by tool_name order by n desc limit 8`
        )
        .all()
        .map(plain)
    );

    // recent sessions
    out.recent = db
      .prepare(
        `select id, title, last_activity_description, source, model, started_at, ended_at,
                last_activity_at, message_count, tool_call_count, input_tokens, output_tokens,
                coalesce(actual_cost_usd, estimated_cost_usd, 0) cost
           from sessions order by started_at desc limit 10`
      )
      .all()
      .map((r) => ({
        id: r.id,
        title: displayTitle(r),
        source: r.source,
        model: r.model,
        startedAt: r.started_at * 1000,
        endedAt: r.ended_at ? r.ended_at * 1000 : null,
        durationMs: Math.max(0, ((r.ended_at || r.last_activity_at || r.started_at) - r.started_at) * 1000),
        messages: r.message_count || 0,
        tools: r.tool_call_count || 0,
        tokens: (r.input_tokens || 0) + (r.output_tokens || 0),
        cost: r.cost || 0,
        open: r.ended_at == null,
      }));
  } catch {
    /* db busy or schema changed - serve what we have */
  } finally {
    db.close();
  }

  return out;
}

/* ---------- agents (one character per recent conversation) ---------- */

const AGENT_LIMIT = 12;
const AGENT_WINDOW = 7 * 86400; // a week of conversations as the office roster

function readAgents() {
  const out = [];
  const now = Math.floor(Date.now() / 1000);
  const db = openDb(STATE_DB);
  if (!db) return out;

  try {
    const rows = db
      .prepare(
        `select id, title, last_activity_description, source, model, parent_session_id,
                started_at, last_activity_at, message_count, tool_call_count,
                input_tokens, output_tokens
           from sessions
          where ended_at is null
            and coalesce(last_activity_at, started_at) > ?
          order by coalesce(last_activity_at, started_at) desc
          limit 150`
      )
      .all(now - AGENT_WINDOW);

    const seen = new Set();
    for (const r of rows) {
      const name = String(r.title || r.last_activity_description || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!name) continue; // untitled cron noise stays out of the office
      const key = name.toLowerCase();
      if (seen.has(key)) continue; // the same conversation re-opened many times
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
      if (out.length >= AGENT_LIMIT) break;
    }
  } catch {
    /* db busy or schema changed */
  } finally {
    db.close();
  }

  return out;
}

/* ---------- public ---------- */

function snapshot() {
  const gateway = readGateway();
  const state = readState();
  const kanban = readKanban();
  const agents = readAgents();

  if (gateway.running) {
    agents.unshift({
      id: 'gateway',
      name: 'Hermes',
      kind: 'gateway',
      parentId: null,
      state: 'idle',
      model: '',
      source: 'gateway',
      task: gateway.platforms.length ? 'gateway · ' + gateway.platforms.join(', ') : 'gateway online',
      tokens: 0,
      tools: 0,
      messages: 0,
      startedAt: Date.now(),
      lastActivity: Date.now(),
    });
  }

  let status = gateway.running ? 'online' : 'offline';
  if (state.active && state.active.fresh) status = 'working';

  return { ...state, agents, gateway, kanban, status, updatedAt: Date.now() };
}

module.exports = { snapshot, HOME };
