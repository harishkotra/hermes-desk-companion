'use strict';

// Shared helpers for the local agent adapters.

const fs = require('fs');
const path = require('path');

function walk(dir, filter, out) {
  out = out || [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, filter, out);
    else if (!filter || filter(p)) out.push(p);
  }
  return out;
}

function stateFor(lastMs) {
  const age = (Date.now() - Number(lastMs || 0)) / 1000;
  if (age < 180) return 'working';
  if (age < 3600) return 'idle';
  return 'away';
}

function baseName(p) {
  const s = String(p == null ? '' : p).replace(/[\\/]+$/, '');
  return path.basename(s) || 'agent';
}

function projectName(cwd) {
  const b = baseName(cwd);
  if (!b || b.length <= 2 || /^(tmp|temp|t)$/i.test(b)) return 'scratch';
  return b;
}

function str(v, max) {
  const s = String(v == null ? '' : v)
    .replace(/\s+/g, ' ')
    .trim();
  return max && s.length > max ? s.slice(0, max - 1) + '…' : s;
}

module.exports = { walk, stateFor, baseName, projectName, str };
