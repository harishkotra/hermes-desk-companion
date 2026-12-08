'use strict';

// Aggregates every local agent runtime into the office roster.
// Each adapter exposes { runtime, agents() } and reads only metadata.

const ADAPTERS = [require('./claude'), require('./opencode'), require('./pi'), require('./orca')];

function runtimes() {
  return ADAPTERS.map((a) => ({ ...a.runtime }));
}

function list() {
  const out = [];
  for (const a of ADAPTERS) {
    try {
      for (const agent of a.agents()) {
        if (!agent) continue;
        out.push({ ...agent, runtime: a.runtime });
      }
    } catch {
      /* one broken adapter must never take the office down */
    }
  }
  return out;
}

module.exports = { list, runtimes };
