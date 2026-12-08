'use strict';

// Pi agents: one character per session in ~/.pi/agent/sessions/<project>/*.jsonl.
// Metadata only - cwd, model changes, token usage, timestamps.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { walk, stateFor, projectName } = require('./util');

const HOME = process.env.PI_HOME || path.join(os.homedir(), '.pi');
const SESSIONS = path.join(HOME, 'agent', 'sessions');
const LIMIT = 5;
const WINDOW = 30 * 86400 * 1000;
const runtime = { id: 'pi', name: 'Pi', color: '#7fa88b' };

const cache = new Map();

function parse(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  const hit = cache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.value;

  let cwd = '';
  let session = '';
  let model = '';
  let last = 0;
  let tokens = 0;
  let msgs = 0;

  try {
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      if (!line) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (j.cwd) cwd = j.cwd;
      if (j.type === 'session' && j.id) session = j.id;
      if (j.type === 'model_change' && j.modelId) model = j.modelId;
      const t = Date.parse(j.timestamp || (j.message && j.message.timestamp) || '');
      if (t > last) last = t;
      if (j.type === 'message' && j.message) {
        msgs++;
        if (j.message.model) model = j.message.model;
        const u = j.message.usage;
        if (u && typeof u === 'object') {
          tokens +=
            (u.input || 0) + (u.output || 0) + (u.input_tokens || 0) + (u.output_tokens || 0) +
            (u.cacheRead || 0) + (u.cacheWrite || 0);
        }
      }
    }
  } catch {
    return null;
  }

  if (!last) last = st.mtimeMs;
  const value = { cwd, session, model, last, tokens, msgs };
  cache.set(file, { mtime: st.mtimeMs, size: st.size, value });
  if (cache.size > 300) cache.clear();
  return value;
}

function agents() {
  const now = Date.now();
  const recent = [];
  for (const f of walk(SESSIONS, (p) => p.endsWith('.jsonl'))) {
    try {
      const st = fs.statSync(f);
      if (now - st.mtimeMs < WINDOW) recent.push({ f, mtime: st.mtimeMs });
    } catch {
      /* vanished */
    }
  }
  recent.sort((a, b) => b.mtime - a.mtime);

  const out = [];
  const seen = new Set();
  for (const { f } of recent.slice(0, 10)) {
    const s = parse(f);
    if (!s) continue;
    const id = 'pi:' + (s.session || path.basename(f, '.jsonl'));
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: projectName(s.cwd),
      kind: 'session',
      parentId: null,
      state: stateFor(s.last),
      model: s.model,
      source: 'pi',
      task: s.model ? 'pi · ' + s.model : 'pi agent',
      tokens: s.tokens,
      tools: 0,
      messages: s.msgs,
      startedAt: s.last,
      lastActivity: s.last,
    });
    if (out.length >= LIMIT) break;
  }
  return out;
}

module.exports = { runtime, agents };
