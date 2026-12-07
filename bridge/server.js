#!/usr/bin/env node
'use strict';

// Hermes HUD bridge
// - serves the HUD from ../hud
// - reads ~/.hermes (state.db, kanban.db, gateway state) for real stats
// - accepts live agent events on POST /event
// - streams the merged state to the display over SSE on GET /events

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const hermes = require('./hermes');

const PORT = Number(process.env.PORT || 8080);
const HUD_DIR = path.join(__dirname, '..', 'hud');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/* ---------- live hook state ---------- */

const live = { job: null, lastJob: null, events: [] };

function pushEvent(type, text) {
  live.events.unshift({ ts: Date.now(), type, text });
  live.events = live.events.slice(0, 40);
}

function apply(evt) {
  const type = String(evt.type || 'note');
  const now = Date.now();

  if (type === 'job.started') {
    live.job = {
      id: 'j' + now,
      task: evt.task || evt.title || 'untitled job',
      model: evt.model || '',
      startedAt: now,
      tools: [],
      tokens: 0,
    };
    pushEvent(type, `▸ ${live.job.task}`);
  } else if (type === 'tool.call') {
    if (live.job) {
      live.job.tools.push({ name: evt.tool || 'tool', detail: evt.detail || '', ts: now });
      live.job.tools = live.job.tools.slice(-8);
    }
    pushEvent(type, `⚙ ${evt.tool || 'tool'}${evt.detail ? ' · ' + evt.detail : ''}`);
  } else if (type === 'job.finished' || type === 'job.failed') {
    const ok = type === 'job.finished';
    const job = live.job || { task: evt.task || 'job', startedAt: now - (evt.durationMs || 0) };
    live.lastJob = {
      id: 'j' + (job.startedAt || now),
      task: evt.task || job.task,
      status: ok ? 'ok' : 'err',
      durationMs: evt.durationMs != null ? evt.durationMs : Math.max(0, now - job.startedAt),
      tokens: evt.tokens != null ? evt.tokens : job.tokens || 0,
      cost: evt.cost || 0,
      endedAt: now,
    };
    live.job = null;
    pushEvent(type, `${ok ? '✓' : '✗'} ${live.lastJob.task} · ${(live.lastJob.durationMs / 1000).toFixed(1)}s`);
  } else {
    pushEvent(type, evt.text || type);
  }

  broadcast();
}

/* ---------- merged snapshot ---------- */

function merged() {
  const snap = hermes.snapshot();
  return {
    ...snap,
    status: live.job ? 'working' : snap.status,
    job: live.job,
    lastJob: live.lastJob,
    events: live.events,
    live: !!live.job,
  };
}

/* ---------- SSE ---------- */

const clients = new Set();

function sse(req, res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 1500\n\n');
  res.write(`data: ${JSON.stringify(merged())}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
}

function broadcast() {
  if (!clients.size) return;
  let payload;
  try {
    payload = `data: ${JSON.stringify(merged())}\n\n`;
  } catch {
    return;
  }
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

// real data changes on its own (sessions, gateway) - keep the HUD fresh
setInterval(broadcast, 3000);
setInterval(() => {
  for (const res of clients) {
    try {
      res.write(': ping\n\n');
    } catch {
      clients.delete(res);
    }
  }
}, 15000).unref();

/* ---------- http ---------- */

function json(res, obj) {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req, cb) {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 1e6) req.destroy();
  });
  req.on('end', () => cb(body));
}

function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(HUD_DIR, rel));
  if (!file.startsWith(HUD_DIR)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = u.pathname;

  if (p === '/events' && req.method === 'GET') return sse(req, res);
  if ((p === '/state' || p === '/snapshot') && req.method === 'GET') return json(res, merged());
  if (p === '/health') return json(res, { ok: true, uptime: process.uptime(), clients: clients.size });

  if (p === '/event') {
    if (req.method === 'GET') {
      apply(Object.fromEntries(u.searchParams));
      return json(res, { ok: true });
    }
    if (req.method === 'POST') {
      return readBody(req, (body) => {
        let evt = {};
        try {
          evt = JSON.parse(body || '{}');
        } catch {
          evt = Object.fromEntries(new URLSearchParams(body));
        }
        apply(evt);
        json(res, { ok: true });
      });
    }
  }

  if (p === '/reset' && req.method === 'POST') {
    live.job = null;
    live.lastJob = null;
    live.events = [];
    broadcast();
    return json(res, { ok: true });
  }

  serveStatic(res, p);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[hermes-hud] bridge on http://0.0.0.0:${PORT}  hermes=${hermes.HOME}`);
});
