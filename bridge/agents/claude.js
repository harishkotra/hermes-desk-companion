'use strict';

// Claude Code agents: one character per session transcript in
// ~/.claude/projects/<project>/<session>.jsonl. Subagent transcripts
// (agentId / isSidechain) become child characters.
// Metadata only - model, project, tool names, timestamps, token counts.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { walk, stateFor, projectName } = require('./util');

const HOME = process.env.CLAUDE_HOME || path.join(os.homedir(), '.claude');
const PROJECTS = path.join(HOME, 'projects');
const LIMIT = 5;
const WINDOW = 30 * 86400 * 1000;
const runtime = { id: 'claude', name: 'Claude Code', color: '#d97757' };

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
  let tool = '';
  let last = 0;
  let tokens = 0;
  let msgs = 0;
  let sub = false;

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
      if (j.sessionId) session = j.sessionId;
      if (j.agentId || j.isSidechain) sub = true;
      const t = Date.parse(j.timestamp || '');
      if (t > last) last = t;
      if (j.type === 'assistant' && j.message) {
        msgs++;
        if (j.message.model && j.message.model !== '<synthetic>') model = j.message.model;
        const u = j.message.usage;
        if (u) tokens += (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0);
        const content = j.message.content;
        if (Array.isArray(content)) {
          for (const c of content) if (c && c.type === 'tool_use' && c.name) tool = c.name;
        }
      } else if (j.type === 'user') {
        msgs++;
      }
    }
  } catch {
    return null;
  }

  if (!last) last = st.mtimeMs;
  const value = { cwd, session, model, tool, last, tokens, msgs, sub };
  cache.set(file, { mtime: st.mtimeMs, size: st.size, value });
  if (cache.size > 500) cache.clear();
  return value;
}

function agents() {
  const now = Date.now();
  const all = [];
  for (const f of walk(PROJECTS, (p) => p.endsWith('.jsonl'))) {
    try {
      all.push({
        f,
        mtime: fs.statSync(f).mtimeMs,
        scratch: /-private-var-folders|-private-tmp|[-/]tmp[-/]|-scratch/i.test(f),
      });
    } catch {
      /* vanished */
    }
  }
  all.sort((a, b) => b.mtime - a.mtime);

  // Keep a few real project sessions in the cast even when they are old;
  // recent scratch runs still outrank them only if they are working.
  const real = all.filter((e) => !e.scratch).slice(0, 4);
  const pool = [];
  const seenFiles = new Set();
  for (const e of all.filter((x) => now - x.mtime < WINDOW).concat(real)) {
    if (seenFiles.has(e.f)) continue;
    seenFiles.add(e.f);
    pool.push(e);
  }
  pool.sort((a, b) => a.scratch - b.scratch || b.mtime - a.mtime);

  const parsed = [];
  for (const { f } of pool.slice(0, 30)) {
    const s = parse(f);
    if (s) parsed.push({ ...s, file: f });
  }
  const rank = (s) => (stateFor(s.last) === 'working' ? 0 : projectName(s.cwd) === 'scratch' ? 2 : 1);
  parsed.sort((a, b) => rank(a) - rank(b) || b.last - a.last);

  const out = [];
  const seen = new Set();
  for (const s of parsed) {
    const id = 'claude:' + (s.session || path.basename(s.file, '.jsonl')) + (s.sub ? ':' + path.basename(s.file, '.jsonl').slice(-6) : '');
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: projectName(s.cwd) + (s.sub ? ' · sub' : ''),
      kind: s.sub ? 'subagent' : 'session',
      parentId: null,
      state: stateFor(s.last),
      model: s.model,
      source: 'claude',
      task: s.tool ? 'tool · ' + s.tool : s.model ? 'claude · ' + s.model : 'claude code',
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
