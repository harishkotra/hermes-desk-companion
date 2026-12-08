'use strict';

/* HERMES // virtual office
 * A Gather-style room where every recent Hermes conversation is a little
 * person walking around. Fed by the bridge over SSE (/events), drawn on one
 * canvas with no dependencies.
 */

(function () {
  /* ---------------- utils ---------------- */

  const $ = (s) => document.querySelector(s);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  function fmtNum(n) {
    n = Number(n) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e4) return Math.round(n / 1e3) + 'k';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return String(Math.round(n));
  }

  function timeAgo(ts) {
    if (!ts) return '–';
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  }

  /* ---------------- canvas ---------------- */

  const W = 1280;
  const H = 800;
  const canvas = $('#office');
  const ctx = canvas.getContext('2d');
  const view = { s: 1, ox: 0, oy: 0, dpr: 1, cw: W, ch: H };

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = canvas.clientWidth || window.innerWidth;
    const ch = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    view.dpr = dpr;
    view.cw = cw;
    view.ch = ch;
    view.s = Math.min(cw / W, ch / H);
    view.ox = (cw - W * view.s) / 2;
    view.oy = (ch - H * view.s) / 2;
  }
  window.addEventListener('resize', resize);
  resize();

  function rr(x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function shadow(x, y, rx, ry, a) {
    ctx.fillStyle = 'rgba(43, 48, 64, ' + (a == null ? 0.14 : a) + ')';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function toWorld(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const s = Math.min(r.width / W, r.height / H);
    const ox = (r.width - W * s) / 2;
    const oy = (r.height - H * s) / 2;
    return { x: (clientX - r.left - ox) / s, y: (clientY - r.top - oy) / s };
  }

  /* ---------------- layout ---------------- */

  const ROOM = { x: 32, y: 56, w: 1216, h: 712 };
  const FLOOR = { x: 52, y: 96, w: 1176, h: 640 };
  const DOOR = { x: 640, y: 716 };

  const DESKS = [190, 410, 630, 850, 1070].map((cx) => ({ cx, x: cx - 55, y: 150, w: 110, h: 46 }));
  const TABLE = { x: 530, y: 445, w: 220, h: 110, cx: 640, cy: 500 };
  const SOFA = { x: 120, y: 610, w: 240, h: 60 };
  const COFFEE = { x: 210, y: 528, w: 120, h: 44 };
  const COUNTER = { x: 920, y: 670, w: 280, h: 48 };
  const COOLER = { x: 850, y: 664, w: 34, h: 44 };
  const SHELF = { x: 1178, y: 160, w: 50, h: 150 };
  const BOARD = { x: 80, y: 330, w: 160, h: 40 };
  const PLANTS = [
    { x: 78, y: 690, s: 1 },
    { x: 78, y: 170, s: 0.9 },
    { x: 1196, y: 470, s: 1.05 },
    { x: 1210, y: 640, s: 0.8 },
  ];

  const OBSTACLES = [];
  DESKS.forEach((d) => OBSTACLES.push({ x: d.x, y: d.y, w: d.w, h: d.h }));
  OBSTACLES.push(TABLE, SOFA, COFFEE, COUNTER, COOLER, SHELF, BOARD);
  PLANTS.forEach((p) => OBSTACLES.push({ x: p.x - 14, y: p.y - 20, w: 28, h: 24 }));

  const SPOTS = [];
  DESKS.forEach((d) => SPOTS.push({ x: d.cx, y: 218, kind: 'desk', owner: null }));
  [
    [575, 430], [640, 424], [705, 430],
    [575, 570], [640, 576], [705, 570],
  ].forEach((s) => SPOTS.push({ x: s[0], y: s[1], kind: 'seat', owner: null }));
  [
    [165, 684, 646], [240, 684, 646], [315, 684, 646],
  ].forEach((s) => SPOTS.push({ x: s[0], y: s[1], sit: s[2], kind: 'sofa', owner: null }));
  SPOTS.push({ x: 270, y: 594, kind: 'chat', owner: null });
  SPOTS.push({ x: 1010, y: 655, kind: 'coffee', owner: null });
  SPOTS.push({ x: 867, y: 646, kind: 'water', owner: null });
  SPOTS.push({ x: 160, y: 390, kind: 'board', owner: null });
  SPOTS.push({ x: 262, y: 120, kind: 'window', owner: null });
  SPOTS.push({ x: 622, y: 120, kind: 'window', owner: null });
  SPOTS.push({ x: 982, y: 120, kind: 'window', owner: null });
  SPOTS.push({ x: 104, y: 672, kind: 'plant', owner: null });
  SPOTS.push({ x: 1174, y: 470, kind: 'plant', owner: null });

  /* ---------------- navigation grid ---------------- */

  const CELL = 16;
  const COLS = Math.floor(W / CELL);
  const ROWS = Math.floor(H / CELL);
  const blocked = new Uint8Array(COLS * ROWS);

  (function buildGrid() {
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const cx = x * CELL + CELL / 2;
        const cy = y * CELL + CELL / 2;
        let b = cx < FLOOR.x + 8 || cx > FLOOR.x + FLOOR.w - 8 || cy < FLOOR.y + 8 || cy > FLOOR.y + FLOOR.h - 8;
        if (!b) {
          for (let i = 0; i < OBSTACLES.length; i++) {
            const o = OBSTACLES[i];
            if (cx > o.x - 7 && cx < o.x + o.w + 7 && cy > o.y - 7 && cy < o.y + o.h + 7) {
              b = true;
              break;
            }
          }
        }
        blocked[y * COLS + x] = b ? 1 : 0;
      }
    }
  })();

  const prev = new Int32Array(COLS * ROWS);

  function nearestOpen(tx, ty) {
    tx = clamp(tx, 0, COLS - 1);
    ty = clamp(ty, 0, ROWS - 1);
    if (!blocked[ty * COLS + tx]) return { x: tx, y: ty };
    for (let r = 1; r < 10; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const x = tx + dx;
          const y = ty + dy;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
          if (!blocked[y * COLS + x]) return { x, y };
        }
      }
    }
    return null;
  }

  function findPath(x0, y0, x1, y1) {
    const a = nearestOpen(Math.floor(x0 / CELL), Math.floor(y0 / CELL));
    const b = nearestOpen(Math.floor(x1 / CELL), Math.floor(y1 / CELL));
    if (!a || !b) return null;
    const start = a.y * COLS + a.x;
    const goal = b.y * COLS + b.x;
    if (start === goal) return [{ x: x1, y: y1 }];

    prev.fill(-1);
    const queue = new Int32Array(COLS * ROWS);
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    prev[start] = start;

    while (head < tail) {
      const c = queue[head++];
      if (c === goal) break;
      const cx = c % COLS;
      const cy = (c / COLS) | 0;
      const neighbours = [c + 1, c - 1, c + COLS, c - COLS];
      for (let i = 0; i < 4; i++) {
        const n = neighbours[i];
        if (n < 0 || n >= COLS * ROWS || prev[n] !== -1) continue;
        const nx = n % COLS;
        if (i < 2 && Math.abs(nx - cx) > 1) continue;
        if (blocked[n]) continue;
        prev[n] = c;
        queue[tail++] = n;
      }
    }

    if (prev[goal] === -1) return null;
    const path = [];
    let c = goal;
    while (c !== start) {
      path.push({ x: (c % COLS) * CELL + CELL / 2, y: Math.floor(c / COLS) * CELL + CELL / 2 });
      c = prev[c];
    }
    path.reverse();
    if (path.length) path[path.length - 1] = { x: x1, y: y1 };
    else path.push({ x: x1, y: y1 });
    return path;
  }

  function randomOpen() {
    for (let i = 0; i < 80; i++) {
      const x = 4 + ((Math.random() * (COLS - 8)) | 0);
      const y = 6 + ((Math.random() * (ROWS - 12)) | 0);
      if (!blocked[y * COLS + x]) return { x: x * CELL + CELL / 2, y: y * CELL + CELL / 2 };
    }
    return { x: 640, y: 400 };
  }

  /* ---------------- the people ---------------- */

  const SHIRTS = ['#e08a6d', '#7fa88b', '#6a8fbf', '#c98bb9', '#e3b45c', '#5f9ea0', '#a47fb8', '#cf7f7f', '#8fae93'];
  const HAIRS = ['#2b2320', '#4a3226', '#7a5230', '#d9b26f', '#8b8f9a', '#3a2f4a'];
  const SKINS = ['#f1c9a5', '#e0b08a', '#c98d63', '#a86b43'];
  const PANTS = ['#3a4152', '#4a3f57', '#2f3b4a', '#54463a'];
  const STATE_COLOR = { working: '#5ef2c4', idle: '#ffb454', away: '#7c8ea3' };
  const IDLE_CHATTER = ['☕ coffee', 'thinking…', 'brb', '👀', 'reading', '…', 'good idea', 'hmm'];

  const people = new Map();
  const siteMeta = new Map();
  const spotSets = new Map();
  let sites = [];
  let activeSite = null;
  let activeKind = 'local';
  let activeSince = Date.now();
  let manualUntil = 0;
  let roomSig = '';
  const roomsEl = $('#rooms');

  function spotsFor(site) {
    if (!spotSets.has(site)) spotSets.set(site, SPOTS.map((s) => ({ ...s, owner: null })));
    return spotSets.get(site);
  }

  class Person {
    constructor(data, key) {
      this.id = key || data.id;
      this.site = data.site || 'local';
      this.runtime = data.runtime || null;
      this.data = data;
      const h = hash(this.id);
      this.shirt = data.kind === 'gateway' ? '#5ef2c4' : SHIRTS[h % SHIRTS.length];
      this.hair = HAIRS[(h >>> 3) % HAIRS.length];
      this.skin = SKINS[(h >>> 7) % SKINS.length];
      this.pants = PANTS[(h >>> 11) % PANTS.length];
      this.x = DOOR.x + rand(-16, 16);
      this.y = DOOR.y;
      this.dir = 1;
      this.phase = rand(0, 6);
      this.speed = 60;
      this.moving = false;
      this.path = [];
      this.wait = rand(0.3, 1.6);
      this.spot = null;
      this.sitting = null;
      this.leaving = false;
      this.dead = false;
      this.bubble = '';
      this.bubbleUntil = 0;
      this.nextChatter = rand(3, 12);
      this.blinkAt = rand(2, 6);
    }

    setData(data) {
      this.data = data;
      if (this.leaving) {
        this.leaving = false;
        this.dead = false;
        this.path = [];
        this.wait = rand(0.4, 1.2);
      }
      if (data.state === 'working') {
        this.bubble = data.task || data.name || 'working…';
        this.bubbleUntil = Date.now() + 60000;
      }
    }

    get state() {
      return this.data.state || 'idle';
    }

    release() {
      if (this.spot && this.spot.owner === this.id) this.spot.owner = null;
      this.spot = null;
      this.sitting = null;
    }

    leave() {
      this.release();
      this.leaving = true;
      this.path = findPath(this.x, this.y, DOOR.x, DOOR.y) || [];
      if (!this.path.length) this.dead = true;
    }

    target(x, y) {
      const path = findPath(this.x, this.y, x, y);
      if (!path || !path.length) return false;
      this.path = path;
      return true;
    }

    wander() {
      this.release();
      const spots = spotsFor(this.site);
      const working = this.state === 'working';
      let spot = null;

      if (working) {
        const desks = spots.filter((s) => !s.owner && (s.kind === 'desk' || s.kind === 'seat'));
        if (desks.length && this.sitting !== 'desk') spot = pick(desks);
      } else if (Math.random() < 0.6) {
        const free = spots.filter((s) => !s.owner && s.kind !== 'desk' && s.kind !== 'seat');
        if (free.length) {
          if (this.state === 'away') {
            const rest = free.filter((s) => s.kind === 'sofa' || s.kind === 'plant' || s.kind === 'chat');
            spot = rest.length ? pick(rest) : pick(free);
          } else {
            spot = pick(free);
          }
        }
      }

      let tx;
      let ty;
      if (spot) {
        spot.owner = this.id;
        this.spot = spot;
        tx = spot.x;
        ty = spot.y;
      } else {
        const p = randomOpen();
        tx = p.x;
        ty = p.y;
      }

      if (!this.target(tx, ty)) {
        if (spot) spot.owner = null;
        this.spot = null;
        this.wait = rand(0.8, 2);
      }
    }

    arrive() {
      const now = Date.now();
      this.moving = false;
      if (this.spot && (this.spot.kind === 'desk' || this.spot.kind === 'seat') && this.state === 'working') {
        this.sitting = 'desk';
        this.wait = rand(20, 40);
        this.bubble = this.data.task || this.data.name || 'working…';
        this.bubbleUntil = now + 30000;
      } else if (this.spot && this.spot.kind === 'sofa') {
        this.sitting = 'sofa';
        this.wait = rand(10, 22);
      } else if (this.spot) {
        this.wait = rand(5, 12);
      } else {
        this.wait = rand(2.5, 7);
      }
    }

    update(dt, t) {
      if (this.dead) return;
      this.speed = this.state === 'working' ? 92 : this.state === 'away' ? 38 : 62;

      if (this.leaving) {
        this.walk(dt);
        if (!this.path.length) this.dead = true;
        return;
      }

      if (this.state !== 'working' && this.sitting === 'desk') {
        this.release();
        this.wait = 0.4;
      }

      if (this.path.length) {
        this.walk(dt);
        if (!this.path.length) this.arrive();
      } else if (this.wait > 0) {
        this.wait -= dt;
        this.moving = false;
        if (this.sitting === 'desk' && this.state === 'working') {
          this.wait = Math.max(this.wait, 0.1);
          if (this.wait < 1) this.wait = rand(10, 20);
        }
      } else {
        this.wander();
      }

      this.chatter(dt);
      this.phase += dt * (this.moving ? 7 : 1.2);
    }

    walk(dt) {
      const wp = this.path[0];
      const dx = wp.x - this.x;
      const dy = wp.y - this.y;
      const d = Math.hypot(dx, dy) || 0.001;
      const step = this.speed * dt;
      this.moving = true;
      if (Math.abs(dx) > 0.8) this.dir = dx < 0 ? -1 : 1;
      if (d <= step) {
        this.x = wp.x;
        this.y = wp.y;
        this.path.shift();
      } else {
        this.x += (dx / d) * step;
        this.y += (dy / d) * step;
      }
    }

    chatter(dt) {
      const now = Date.now();
      if (this.state === 'working') {
        this.bubble = this.data.task || this.data.name || 'working…';
        this.bubbleUntil = now + 2000;
        return;
      }
      this.nextChatter -= dt;
      if (this.nextChatter <= 0) {
        this.nextChatter = rand(6, 16);
        if (this.sitting === 'sofa') this.bubble = 'z z';
        else this.bubble = pick(IDLE_CHATTER);
        this.bubbleUntil = now + 3500;
      }
    }
  }

  /* ---------------- state from the bridge ---------------- */

  let latest = null;
  let connected = false;
  let openId = null;

  const countEl = $('#agentCount');
  const connEl = $('#conn');
  const offlineEl = $('#offline');
  const hintEl = $('#hint');
  const cardEl = $('#card');

  function setConnected(ok) {
    if (connected === ok) return;
    connected = ok;
    connEl.dataset.state = ok ? 'online' : 'offline';
    connEl.querySelector('b').textContent = ok ? 'live' : 'offline';
    offlineEl.hidden = ok;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function selectSite(id, manual, dir) {
    if (!siteMeta.has(id)) return;
    const changed = activeSite !== null && activeSite !== id;
    const oldIdx = sites.findIndex((s) => s.id === activeSite);
    const newIdx = sites.findIndex((s) => s.id === id);
    activeSite = id;
    activeKind = siteMeta.get(id).kind || 'remote';
    activeSince = Date.now();
    if (manual) manualUntil = Date.now() + 60000;
    usePalette(activeKind);
    roomSig = '';
    renderRooms();
    if (changed) {
      const d = dir != null ? dir : newIdx >= oldIdx ? 1 : -1;
      canvas.classList.remove('slide-next', 'slide-prev');
      void canvas.offsetWidth;
      canvas.classList.add(d > 0 ? 'slide-next' : 'slide-prev');
    }
  }

  function cycleSite(dir) {
    if (sites.length < 2) return;
    const i = Math.max(0, sites.findIndex((s) => s.id === activeSite));
    const next = sites[(i + dir + sites.length) % sites.length];
    selectSite(next.id, true, dir);
  }

  function renderRooms() {
    const sig = sites.map((s) => s.id + ':' + s.agents + ':' + s.online).join('|') + '#' + activeSite;
    if (sig === roomSig) return;
    roomSig = sig;
    roomsEl.innerHTML = sites
      .map(
        (s) =>
          `<button class="room ${s.id === activeSite ? 'active' : ''} ${s.online ? '' : 'offline'}" data-site="${esc(s.id)}" style="--c:${esc(s.color || '#5ef2c4')}">` +
          `<i></i><b>${esc(s.name || s.id)}</b><span class="n">${s.agents || 0}</span></button>`
      )
      .join('');
  }

  roomsEl.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('.room') : null;
    if (!btn) return;
    selectSite(btn.getAttribute('data-site'), true);
  });

  function applyState(s) {
    latest = s;
    const list = Array.isArray(s.sites) && s.sites.length
      ? s.sites
      : [{ id: 'local', name: 'local', color: '#5ef2c4', kind: 'local', online: true, agents: 0 }];

    sites = list;
    siteMeta.clear();
    list.forEach((site) => siteMeta.set(site.id, site));

    if (!activeSite || !siteMeta.has(activeSite)) {
      activeSite = list[0].id;
      activeKind = list[0].kind || 'local';
      activeSince = Date.now();
      usePalette(activeKind);
    }

    const incoming = new Map();
    (s.agents || []).forEach((a) => {
      const site = a.site || list[0].id;
      incoming.set(site + '::' + a.id, a);
    });

    incoming.forEach((data, id) => {
      let p = people.get(id);
      if (!p) {
        p = new Person(data, id);
        people.set(id, p);
      } else {
        p.setData(data);
      }
    });
    people.forEach((p, id) => {
      if (!incoming.has(id) && !p.leaving) p.leave();
    });

    const n = incoming.size;
    const working = (s.agents || []).filter((a) => a.state === 'working').length;
    const runtimeCount = new Set((s.agents || []).map((a) => (a.runtime ? a.runtime.id : null)).filter(Boolean)).size;
    countEl.textContent =
      n + (n === 1 ? ' agent' : ' agents') +
      (working ? ' · ' + working + ' working' : '') +
      (runtimeCount > 1 ? ' · ' + runtimeCount + ' runtimes' : '');
    renderRooms();
    if (openId) renderCard();
  }

  function connect() {
    const es = new EventSource('/events');
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (e) => {
      setConnected(true);
      try {
        applyState(JSON.parse(e.data));
      } catch (err) {
        /* ignore malformed frame */
      }
    };
  }

  /* ---------------- agent card ---------------- */

  function renderCard() {
    const p = openId ? people.get(openId) : null;
    if (!p) {
      cardEl.hidden = true;
      openId = null;
      return;
    }
    const d = p.data;
    cardEl.hidden = false;
    $('#cardName').textContent = d.name || 'agent';
    $('#cardSub').textContent = (d.runtime ? d.runtime.name + ' · ' : '') + (d.kind || 'agent') + ' · ' + (d.state || 'idle') + (d.source ? ' · ' + d.source : '');
    $('#cardTask').textContent = d.task || d.name || '–';
    $('#cardModel').textContent = d.model || '–';
    $('#cardSource').textContent = d.source || '–';
    $('#cardTokens').textContent = fmtNum(d.tokens);
    $('#cardTools').textContent = String(d.tools || 0);
    $('#cardSeen').textContent = timeAgo(d.lastActivity);
  }

  function openCard(p) {
    openId = p.id;
    renderCard();
  }

  $('#cardX').addEventListener('click', () => {
    openId = null;
    cardEl.hidden = true;
  });

  function tapAt(clientX, clientY) {
    const w = toWorld(clientX, clientY);
    let best = null;
    let bestD = 34;
    people.forEach((p) => {
      if (p.site !== activeSite) return;
      const d = Math.hypot(p.x - w.x, p.y - 12 - w.y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    });
    if (best) openCard(best);
    else {
      openId = null;
      cardEl.hidden = true;
    }
  }

  // tap = open an agent, horizontal drag = change room
  let gesture = null;

  canvas.addEventListener('pointerdown', (e) => {
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now() };
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* older webviews */
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!gesture || gesture.id !== e.pointerId) return;
    const g = gesture;
    gesture = null;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    const dt = Date.now() - g.t;

    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 900) {
      cycleSite(dx < 0 ? 1 : -1);
      return;
    }
    if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 800) tapAt(e.clientX, e.clientY);
  });

  canvas.addEventListener('pointercancel', () => {
    gesture = null;
  });

  setTimeout(() => hintEl.classList.add('gone'), 9000);

  /* ---------------- drawing: room ---------------- */

  const BASE_PALETTE = {
    wall: '#343b4d',
    wallDark: '#272d3c',
    floor: '#e9e0cd',
    floorLine: '#ddd2bb',
    rug: '#dbe5d6',
    rugLine: '#c6d4c1',
    lounge: '#f0dcc8',
    loungeLine: '#e2c7ac',
    ink: '#2b3040',
    wood: '#c99b6c',
    woodDark: '#a97c50',
    woodLight: '#dcb488',
    cream: '#f6f1e4',
    sage: '#9db79b',
    mint: '#5ef2c4',
    coral: '#e08a6d',
    mustard: '#e3b45c',
    plum: '#a47fb8',
    slate: '#4a5266',
    skyA: '#b9d4e6',
    skyB: '#f3e6d3',
    sofa: '#8fae93',
    sofaSeat: '#a3bfa6',
    sofaArm: '#84a488',
    pillow: '#e08a6d',
  };

  const ROOM_PALETTES = {
    remote: {
      wall: '#3a4438',
      floor: '#e8e6d4',
      floorLine: '#dcdac4',
      rug: '#dce6d0',
      rugLine: '#c8d5b8',
      lounge: '#efe3cd',
      loungeLine: '#ddcbb0',
      sofa: '#c9a24a',
      sofaSeat: '#d8b45e',
      sofaArm: '#b8943f',
      pillow: '#e08a6d',
      skyA: '#b9d4e6',
      skyB: '#f3e6d3',
    },
    cloud: {
      wall: '#2f3747',
      floor: '#dfe6ee',
      floorLine: '#d2dbe6',
      rug: '#d7e0ec',
      rugLine: '#c2cfdf',
      lounge: '#e3e9f0',
      loungeLine: '#ccd6e2',
      sofa: '#7c8ea3',
      sofaSeat: '#93a5b9',
      sofaArm: '#6b7c90',
      pillow: '#8ab4ff',
      skyA: '#9fb6cf',
      skyB: '#dbe4ec',
    },
  };

  const PALETTE = Object.assign({}, BASE_PALETTE);

  function usePalette(kind) {
    Object.assign(PALETTE, BASE_PALETTE, ROOM_PALETTES[kind] || {});
  }
  usePalette('local');

  const dust = [];
  for (let i = 0; i < 26; i++) {
    dust.push({ x: rand(80, 1200), y: rand(100, 700), r: rand(0.6, 1.8), vx: rand(-3, 6), vy: rand(-4, 2), a: rand(0.06, 0.2) });
  }

  const windows = [
    { x: 190, w: 190 },
    { x: 550, w: 190 },
    { x: 910, w: 190 },
  ];

  function drawBackdrop() {
    ctx.fillStyle = '#0a0d13';
    ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(640, 400, 80, 640, 400, 720);
    g.addColorStop(0, 'rgba(70, 92, 112, 0.22)');
    g.addColorStop(1, 'rgba(10, 13, 19, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  function drawWalls(t) {
    rr(ROOM.x, ROOM.y, ROOM.w, ROOM.h, 22);
    ctx.fillStyle = PALETTE.wall;
    ctx.fill();

    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    rr(ROOM.x + 3, ROOM.y + 3, ROOM.w - 6, ROOM.h - 6, 19);
    ctx.stroke();

    // windows in the top wall
    windows.forEach((win, i) => {
      const y = 62;
      const h = 28;
      rr(win.x - 5, y - 5, win.w + 10, h + 10, 5);
      ctx.fillStyle = '#242a38';
      ctx.fill();

      const sky = ctx.createLinearGradient(0, y, 0, y + h);
      sky.addColorStop(0, PALETTE.skyA);
      sky.addColorStop(1, PALETTE.skyB);
      ctx.fillStyle = sky;
      ctx.fillRect(win.x, y, win.w, h);

      // distant skyline
      ctx.fillStyle = 'rgba(90, 110, 130, 0.35)';
      const base = y + h;
      for (let k = 0; k < 7; k++) {
        const bw = 14 + ((i * 7 + k * 5) % 18);
        const bh = 5 + ((k * 7 + i * 3) % 11);
        ctx.fillRect(win.x + 12 + k * 26, base - bh, bw, bh);
      }

      // sun
      ctx.fillStyle = 'rgba(255, 240, 200, 0.85)';
      ctx.beginPath();
      ctx.arc(win.x + win.w - 34 - i * 18, y + 9 + (i % 2) * 4, 6, 0, Math.PI * 2);
      ctx.fill();

      // mullions
      ctx.fillStyle = '#333a4a';
      ctx.fillRect(win.x + win.w / 2 - 2, y, 4, h);
      ctx.fillRect(win.x, y + h / 2 - 1.5, win.w, 3);

      // frame edge
      ctx.strokeStyle = '#5a6378';
      ctx.lineWidth = 2;
      ctx.strokeRect(win.x, y, win.w, h);
    });

    drawPlaque();

    // clock on the right wall
    const cx = 1188;    const cy = 78;
    ctx.fillStyle = PALETTE.cream;
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#8a93a5';
    ctx.lineWidth = 2;
    ctx.stroke();
    const now = new Date();
    const hh = ((now.getHours() % 12) + now.getMinutes() / 60) * (Math.PI / 6) - Math.PI / 2;
    const mm = now.getMinutes() * (Math.PI / 30) - Math.PI / 2;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(hh) * 6, cy + Math.sin(hh) * 6);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(mm) * 9, cy + Math.sin(mm) * 9);
    ctx.stroke();

    // framed print between windows
    const fx = 420;
    const fy = 64;
    rr(fx, fy, 64, 24, 3);
    ctx.fillStyle = '#222836';
    ctx.fill();
    ctx.fillStyle = PALETTE.coral;
    ctx.fillRect(fx + 6, fy + 6, 20, 12);
    ctx.fillStyle = PALETTE.sage;
    ctx.fillRect(fx + 30, fy + 9, 12, 9);
    ctx.fillStyle = PALETTE.mustard;
    ctx.fillRect(fx + 46, fy + 5, 10, 13);

    // door
    ctx.fillStyle = '#1b202b';
    ctx.fillRect(604, 736, 72, 32);
    rr(610, 710, 60, 22, 4);
    ctx.fillStyle = '#c9b79a';
    ctx.fill();
    ctx.fillStyle = '#b7a385';
    ctx.fillRect(612, 714, 56, 3);
    // exit arrow
    ctx.fillStyle = '#5ef2c4';
    ctx.beginPath();
    ctx.moveTo(632, 748);
    ctx.lineTo(640, 740);
    ctx.lineTo(648, 748);
    ctx.closePath();
    ctx.fill();
  }

  function drawPlaque() {
    const site = siteMeta.get(activeSite) || { name: 'local', color: '#5ef2c4', online: true };
    const name = truncate(String(site.name || site.id || 'local').toUpperCase(), 18);
    const color = site.color || '#5ef2c4';
    const x = 745;
    const y = 62;
    const w = 168;
    const h = 26;

    rr(x, y, w, h, 5);
    ctx.fillStyle = 'rgba(20, 25, 33, 0.96)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = site.online ? color : '#5a6572';
    ctx.beginPath();
    ctx.arc(x + 14, y + h / 2, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '600 11px "SF Mono", ui-monospace, Menlo, Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#dfe8e2';
    ctx.fillText(name, x + 24, y + h / 2 + 0.5);

    if (!site.online) {
      ctx.font = '9px "SF Mono", ui-monospace, Menlo, Consolas, monospace';
      ctx.fillStyle = '#ffb454';
      ctx.textAlign = 'right';
      ctx.fillText('OFF', x + w - 9, y + h / 2 + 0.5);
      ctx.textAlign = 'left';
    }
  }

  function drawFloor(t) {
    rr(FLOOR.x, FLOOR.y, FLOOR.w, FLOOR.h, 10);
    ctx.fillStyle = PALETTE.floor;
    ctx.fill();

    ctx.save();
    rr(FLOOR.x, FLOOR.y, FLOOR.w, FLOOR.h, 10);
    ctx.clip();

    // planks
    ctx.strokeStyle = PALETTE.floorLine;
    ctx.lineWidth = 1;
    for (let y = FLOOR.y + 16; y < FLOOR.y + FLOOR.h; y += 18) {
      ctx.beginPath();
      ctx.moveTo(FLOOR.x, y);
      ctx.lineTo(FLOOR.x + FLOOR.w, y);
      ctx.stroke();
    }
    for (let y = FLOOR.y; y < FLOOR.y + FLOOR.h; y += 18) {
      const off = ((y / 18) | 0) % 2 ? 90 : 0;
      for (let x = FLOOR.x + off; x < FLOOR.x + FLOOR.w; x += 180) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 18);
        ctx.stroke();
      }
    }

    // afternoon light falling in from the windows
    windows.forEach((win) => {
      const g = ctx.createLinearGradient(0, 96, 0, 360);
      g.addColorStop(0, 'rgba(255, 244, 210, 0.22)');
      g.addColorStop(1, 'rgba(255, 244, 210, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(win.x, 96);
      ctx.lineTo(win.x + win.w, 96);
      ctx.lineTo(win.x + win.w + 70, 360);
      ctx.lineTo(win.x - 50, 360);
      ctx.closePath();
      ctx.fill();
    });

    // rugs
    ctx.beginPath();
    ctx.ellipse(TABLE.cx, TABLE.cy + 6, 258, 142, 0, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.rug;
    ctx.fill();
    ctx.strokeStyle = PALETTE.rugLine;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(TABLE.cx, TABLE.cy + 6, 244, 130, 0, 0, Math.PI * 2);
    ctx.setLineDash([3, 7]);
    ctx.stroke();
    ctx.setLineDash([]);

    rr(96, 486, 348, 232, 14);
    ctx.fillStyle = PALETTE.lounge;
    ctx.fill();
    ctx.strokeStyle = PALETTE.loungeLine;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();

    // inner wall shading
    const sh = ctx.createLinearGradient(0, FLOOR.y, 0, FLOOR.y + 26);
    sh.addColorStop(0, 'rgba(39, 45, 60, 0.22)');
    sh.addColorStop(1, 'rgba(39, 45, 60, 0)');
    ctx.fillStyle = sh;
    ctx.fillRect(FLOOR.x, FLOOR.y, FLOOR.w, 26);

    // dust in the light
    dust.forEach((d) => {
      d.x += d.vx * 0.016;
      d.y += d.vy * 0.016;
      if (d.x < 60) d.x = 1220;
      if (d.x > 1220) d.x = 60;
      if (d.y < 100) d.y = 700;
      if (d.y > 700) d.y = 100;
      ctx.fillStyle = 'rgba(255, 248, 224, ' + d.a + ')';
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  /* ---------------- drawing: furniture ---------------- */

  function drawDesk(d, i) {
    const cx = d.cx;
    const y = d.y;
    shadow(cx, y + 52, 64, 12, 0.12);

    // monitor
    rr(cx - 27, y + 1, 54, 32, 4);
    ctx.fillStyle = '#232936';
    ctx.fill();
    rr(cx - 23, y + 5, 46, 24, 2);
    const screen = ctx.createLinearGradient(0, y + 5, 0, y + 29);
    screen.addColorStop(0, '#123b35');
    screen.addColorStop(1, '#0d2b2a');
    ctx.fillStyle = screen;
    ctx.fill();
    ctx.fillStyle = 'rgba(94, 242, 196, 0.75)';
    for (let k = 0; k < 4; k++) {
      const lw = 8 + ((i * 5 + k * 7) % 22);
      ctx.fillRect(cx - 18, y + 10 + k * 4, lw, 1.6);
    }
    ctx.fillStyle = '#1a202c';
    ctx.fillRect(cx - 3, y + 33, 6, 6);

    // desk top
    rr(d.x, y + 37, d.w, 13, 3);
    ctx.fillStyle = PALETTE.wood;
    ctx.fill();
    ctx.fillStyle = PALETTE.woodLight;
    ctx.fillRect(d.x + 2, y + 38, d.w - 4, 3);
    ctx.fillStyle = PALETTE.woodDark;
    ctx.fillRect(d.x + 2, y + 47, d.w - 4, 3);
    // legs
    ctx.fillStyle = '#8a6644';
    ctx.fillRect(d.x + 6, y + 49, 4, 12);
    ctx.fillRect(d.x + d.w - 10, y + 49, 4, 12);

    // desk clutter
    ctx.fillStyle = PALETTE.cream;
    ctx.fillRect(cx + 22, y + 40, 12, 8);
    ctx.fillStyle = PALETTE.coral;
    ctx.beginPath();
    ctx.arc(cx - 30, y + 42, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // chair
    rr(cx - 13, 206, 26, 12, 5);
    ctx.fillStyle = '#3a4152';
    ctx.fill();
    rr(cx - 11, 218, 22, 8, 4);
    ctx.fillStyle = '#4a5266';
    ctx.fill();
    ctx.fillStyle = '#2c3240';
    ctx.fillRect(cx - 2, 226, 4, 6);
    ctx.beginPath();
    ctx.ellipse(cx, 234, 12, 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawTable(t) {
    shadow(TABLE.cx, TABLE.cy + 34, 130, 26, 0.14);

    // chairs
    const chairs = [
      [575, 432], [640, 426], [705, 432],
      [575, 568], [640, 574], [705, 568],
      [516, 500], [764, 500],
    ];
    chairs.forEach((c) => {
      rr(c[0] - 13, c[1] - 9, 26, 18, 7);
      ctx.fillStyle = '#4a5266';
      ctx.fill();
      rr(c[0] - 10, c[1] - 6, 20, 12, 5);
      ctx.fillStyle = '#5a6378';
      ctx.fill();
    });

    rr(TABLE.x, TABLE.y, TABLE.w, TABLE.h, 30);
    ctx.fillStyle = PALETTE.wood;
    ctx.fill();
    rr(TABLE.x + 5, TABLE.y + 4, TABLE.w - 10, TABLE.h - 12, 26);
    ctx.fillStyle = PALETTE.woodLight;
    ctx.fill();

    // laptop
    rr(TABLE.cx - 34, TABLE.cy - 14, 30, 20, 3);
    ctx.fillStyle = '#232936';
    ctx.fill();
    rr(TABLE.cx - 31, TABLE.cy - 11, 24, 14, 1);
    ctx.fillStyle = '#123b35';
    ctx.fill();
    ctx.fillStyle = 'rgba(94, 242, 196, 0.8)';
    ctx.fillRect(TABLE.cx - 28, TABLE.cy - 8, 12, 1.5);
    ctx.fillRect(TABLE.cx - 28, TABLE.cy - 5, 16, 1.5);

    // papers + mugs
    ctx.fillStyle = PALETTE.cream;
    ctx.fillRect(TABLE.cx + 10, TABLE.cy - 10, 26, 16);
    ctx.strokeStyle = '#d8cfbc';
    ctx.lineWidth = 1;
    ctx.strokeRect(TABLE.cx + 10, TABLE.cy - 10, 26, 16);
    ctx.fillStyle = PALETTE.mustard;
    ctx.beginPath();
    ctx.arc(TABLE.cx + 46, TABLE.cy + 12, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.coral;
    ctx.beginPath();
    ctx.arc(TABLE.cx - 50, TABLE.cy + 16, 5, 0, Math.PI * 2);
    ctx.fill();

    // tiny center plant
    ctx.fillStyle = '#8a6644';
    ctx.fillRect(TABLE.cx - 3, TABLE.cy + 10, 10, 9);
    ctx.fillStyle = PALETTE.sage;
    ctx.beginPath();
    ctx.ellipse(TABLE.cx + 2, TABLE.cy + 3, 9, 10, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSofa(t) {
    shadow(SOFA.x + SOFA.w / 2, SOFA.y + SOFA.h + 4, 128, 12, 0.13);
    // back
    rr(SOFA.x, SOFA.y, SOFA.w, 34, 12);
    ctx.fillStyle = PALETTE.sofa;
    ctx.fill();
    // seat
    rr(SOFA.x + 8, SOFA.y + 20, SOFA.w - 16, 32, 10);
    ctx.fillStyle = PALETTE.sofaSeat;
    ctx.fill();
    // arms
    rr(SOFA.x - 6, SOFA.y + 14, 20, 40, 9);
    ctx.fillStyle = PALETTE.sofaArm;
    ctx.fill();
    rr(SOFA.x + SOFA.w - 14, SOFA.y + 14, 20, 40, 9);
    ctx.fillStyle = PALETTE.sofaArm;
    ctx.fill();
    // cushions
    ctx.strokeStyle = 'rgba(43, 48, 64, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(SOFA.x + 86, SOFA.y + 22);
    ctx.lineTo(SOFA.x + 86, SOFA.y + 50);
    ctx.moveTo(SOFA.x + 160, SOFA.y + 22);
    ctx.lineTo(SOFA.x + 160, SOFA.y + 50);
    ctx.stroke();
    // pillow
    rr(SOFA.x + 180, SOFA.y + 12, 40, 30, 8);
    ctx.fillStyle = PALETTE.coral;
    ctx.fill();
  }

  function drawCoffeeTable(t) {
    shadow(COFFEE.x + 60, COFFEE.y + 48, 62, 9, 0.1);
    rr(COFFEE.x, COFFEE.y, COFFEE.w, COFFEE.h, 8);
    ctx.fillStyle = PALETTE.woodLight;
    ctx.fill();
    ctx.strokeStyle = PALETTE.woodDark;
    ctx.lineWidth = 2;
    ctx.stroke();
    // mug
    ctx.fillStyle = PALETTE.cream;
    ctx.beginPath();
    ctx.arc(COFFEE.x + 28, COFFEE.y + 18, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7a5230';
    ctx.beginPath();
    ctx.arc(COFFEE.x + 28, COFFEE.y + 17, 4.5, 0, Math.PI * 2);
    ctx.fill();
    // book
    rr(COFFEE.x + 54, COFFEE.y + 12, 34, 22, 2);
    ctx.fillStyle = PALETTE.plum;
    ctx.fill();
    ctx.fillStyle = '#f0e9dc';
    ctx.fillRect(COFFEE.x + 58, COFFEE.y + 16, 26, 2);
    ctx.fillRect(COFFEE.x + 58, COFFEE.y + 21, 20, 2);
  }

  function drawCounter(t) {
    shadow(COUNTER.x + COUNTER.w / 2, COUNTER.y + COUNTER.h + 2, 145, 10, 0.12);
    rr(COUNTER.x, COUNTER.y, COUNTER.w, COUNTER.h, 8);
    ctx.fillStyle = '#7f9485';
    ctx.fill();
    rr(COUNTER.x, COUNTER.y, COUNTER.w, 14, 8);
    ctx.fillStyle = PALETTE.cream;
    ctx.fill();
    ctx.fillStyle = '#d9cfba';
    ctx.fillRect(COUNTER.x + 2, COUNTER.y + 12, COUNTER.w - 4, 3);

    // cabinet seams
    ctx.strokeStyle = 'rgba(43, 48, 64, 0.18)';
    ctx.lineWidth = 2;
    for (let x = COUNTER.x + 56; x < COUNTER.x + COUNTER.w; x += 56) {
      ctx.beginPath();
      ctx.moveTo(x, COUNTER.y + 16);
      ctx.lineTo(x, COUNTER.y + COUNTER.h - 4);
      ctx.stroke();
    }

    // coffee machine
    rr(966, 642, 44, 30, 4);
    ctx.fillStyle = '#2f3644';
    ctx.fill();
    ctx.fillStyle = '#4a5266';
    ctx.fillRect(972, 648, 32, 12);
    ctx.fillStyle = PALETTE.mint;
    ctx.fillRect(976, 651, 8, 2);
    ctx.fillStyle = '#1d222c';
    ctx.fillRect(980, 666, 16, 6);
    // steam
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const yy = 638 - k * 7;
      const xx = 988 + Math.sin(t * 2 + k) * 3;
      ctx.moveTo(xx - 3, yy);
      ctx.quadraticCurveTo(xx + 4, yy - 4, xx, yy - 8);
    }
    ctx.stroke();

    // cups
    ctx.fillStyle = PALETTE.cream;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(1046 + k * 13, 664, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    // sink
    rr(1112, 674, 56, 24, 5);
    ctx.fillStyle = '#c9d2d6';
    ctx.fill();
    ctx.strokeStyle = '#8a99a0';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawCooler(t) {
    shadow(COOLER.x + 17, COOLER.y + 46, 24, 6, 0.12);
    rr(COOLER.x, COOLER.y + 12, 34, 34, 4);
    ctx.fillStyle = '#d8dde2';
    ctx.fill();
    rr(COOLER.x + 4, COOLER.y - 10, 26, 26, 8);
    ctx.fillStyle = '#7fb6d9';
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fillRect(COOLER.x + 8, COOLER.y - 6, 5, 16);
    ctx.fillStyle = '#4a5266';
    ctx.fillRect(COOLER.x + 13, COOLER.y + 22, 8, 5);
  }

  function drawShelf(t) {
    shadow(SHELF.x + 25, SHELF.y + SHELF.h + 3, 30, 7, 0.12);
    rr(SHELF.x, SHELF.y, SHELF.w, SHELF.h, 4);
    ctx.fillStyle = '#8a6644';
    ctx.fill();
    ctx.fillStyle = '#6e4f34';
    for (let k = 0; k < 4; k++) {
      const yy = SHELF.y + 12 + k * 35;
      ctx.fillRect(SHELF.x + 4, yy + 24, SHELF.w - 8, 4);
      let xx = SHELF.x + 7;
      const cols = [PALETTE.coral, PALETTE.sage, PALETTE.mustard, PALETTE.plum, '#6a8fbf', '#cf7f7f'];
      let bi = 0;
      while (xx < SHELF.x + SHELF.w - 9) {
        const bw = 4 + ((k * 3 + bi * 5) % 5);
        const bh = 14 + ((k + bi * 3) % 9);
        ctx.fillStyle = cols[(k + bi) % cols.length];
        ctx.fillRect(xx, yy + 24 - bh, bw, bh);
        xx += bw + 2;
        bi++;
      }
    }
  }

  function drawRack(x, y, t, seed) {
    shadow(x + 24, y + 130, 30, 8, 0.14);
    rr(x, y, 48, 128, 5);
    ctx.fillStyle = '#2a313d';
    ctx.fill();
    ctx.strokeStyle = '#1e242e';
    ctx.lineWidth = 2;
    ctx.stroke();
    for (let k = 0; k < 7; k++) {
      const uy = y + 8 + k * 17;
      rr(x + 5, uy, 38, 13, 2);
      ctx.fillStyle = '#343d4b';
      ctx.fill();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      for (let v = 0; v < 3; v++) ctx.fillRect(x + 9, uy + 4 + v * 3, 14, 1.5);
      ctx.fillStyle = Math.sin(t * 2.2 + k * 1.7 + seed) > 0 ? '#5ef2c4' : '#2f7a66';
      ctx.fillRect(x + 33, uy + 4, 3, 3);
      ctx.fillStyle = Math.sin(t * 1.4 + k + seed) > 0 ? '#ffb454' : '#6b5230';
      ctx.fillRect(x + 38, uy + 4, 3, 3);
    }
    ctx.fillStyle = '#8ab4ff';
    ctx.fillRect(x + 8, y + 3, 12, 2);
  }

  function drawBoard(t) {
    shadow(BOARD.x + BOARD.w / 2, BOARD.y + BOARD.h + 8, 82, 8, 0.1);
    // legs
    ctx.strokeStyle = '#6b7280';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(BOARD.x + 20, BOARD.y + BOARD.h);
    ctx.lineTo(BOARD.x + 8, BOARD.y + BOARD.h + 14);
    ctx.moveTo(BOARD.x + BOARD.w - 20, BOARD.y + BOARD.h);
    ctx.lineTo(BOARD.x + BOARD.w - 8, BOARD.y + BOARD.h + 14);
    ctx.stroke();

    rr(BOARD.x, BOARD.y, BOARD.w, BOARD.h, 4);
    ctx.fillStyle = '#f7f6f1';
    ctx.fill();
    ctx.strokeStyle = '#c9cdd4';
    ctx.lineWidth = 2;
    ctx.stroke();

    // kanban scribbles
    const cols = [PALETTE.mint, PALETTE.mustard, PALETTE.coral];
    for (let c = 0; c < 3; c++) {
      const cx = BOARD.x + 16 + c * 48;
      ctx.fillStyle = 'rgba(43, 48, 64, 0.12)';
      ctx.fillRect(cx, BOARD.y + 8, 36, 3);
      for (let k = 0; k < 3 - c; k++) {
        ctx.fillStyle = cols[c];
        ctx.fillRect(cx, BOARD.y + 15 + k * 7, 24 + ((c + k) % 3) * 5, 3);
      }
    }
    // arrow
    ctx.strokeStyle = PALETTE.slate;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(BOARD.x + 120, BOARD.y + 14);
    ctx.lineTo(BOARD.x + 144, BOARD.y + 14);
    ctx.lineTo(BOARD.x + 140, BOARD.y + 10);
    ctx.moveTo(BOARD.x + 144, BOARD.y + 14);
    ctx.lineTo(BOARD.x + 140, BOARD.y + 18);
    ctx.stroke();
  }

  function drawPlant(p, t) {
    const sway = Math.sin(t * 1.3 + p.x * 0.1) * 2.2 * p.s;
    shadow(p.x, p.y + 2, 16 * p.s, 5, 0.12);
    ctx.fillStyle = '#b5654a';
    ctx.beginPath();
    ctx.moveTo(p.x - 10 * p.s, p.y - 12 * p.s);
    ctx.lineTo(p.x + 10 * p.s, p.y - 12 * p.s);
    ctx.lineTo(p.x + 7 * p.s, p.y + 2);
    ctx.lineTo(p.x - 7 * p.s, p.y + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#a1553d';
    ctx.fillRect(p.x - 10 * p.s, p.y - 14 * p.s, 20 * p.s, 4 * p.s);

    const leaves = [
      [-8, -26, -0.5, 12], [7, -28, 0.5, 13], [-2, -36, -0.1, 15],
      [10, -20, 0.9, 10], [-11, -18, -0.9, 11], [2, -22, 0.2, 12],
    ];
    leaves.forEach((l, i) => {
      ctx.fillStyle = i % 2 ? '#6f9273' : '#82a786';
      ctx.beginPath();
      ctx.ellipse(
        p.x + (l[0] + sway * (i + 1) * 0.25) * p.s,
        p.y + l[1] * p.s,
        l[3] * 0.55 * p.s,
        l[3] * p.s,
        l[2],
        0,
        Math.PI * 2
      );
      ctx.fill();
    });
  }

  function drawCat(t) {
    const x = 392;
    const y = 700;
    shadow(x, y + 2, 18, 4, 0.12);
    ctx.fillStyle = '#5a5666';
    ctx.beginPath();
    ctx.ellipse(x, y - 6, 15, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - 13, y - 10, 7, 0, Math.PI * 2);
    ctx.fill();
    // ears
    ctx.beginPath();
    ctx.moveTo(x - 18, y - 15);
    ctx.lineTo(x - 16, y - 21);
    ctx.lineTo(x - 12, y - 16);
    ctx.closePath();
    ctx.fill();
    // tail
    ctx.strokeStyle = '#5a5666';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 13, y - 4);
    ctx.quadraticCurveTo(x + 24, y - 6 + Math.sin(t) * 2, x + 22, y - 14);
    ctx.stroke();
    // zzz
    ctx.fillStyle = 'rgba(43, 48, 64, 0.35)';
    ctx.font = '9px monospace';
    const z = 1 + Math.sin(t * 1.5) * 0.4;
    ctx.fillText('z', x - 8, y - 26 - z * 3);
    ctx.fillText('z', x - 2, y - 32 - z * 5);
  }

  /* ---------------- drawing: people ---------------- */

  function drawPerson(p) {
    const sitting = p.sitting === 'sofa';
    const x = Math.round(p.x);
    const y = Math.round(p.y + (sitting ? -34 : 0));
    const walking = p.moving && !p.sitting;
    const step = walking ? Math.sin(p.phase) : 0;
    const bob = walking ? Math.abs(Math.sin(p.phase)) * 1.6 : 0;
    const desk = p.sitting === 'desk';
    const typing = desk && p.state === 'working' ? Math.sin(Date.now() / 90) : 0;

    // shadow
    ctx.fillStyle = 'rgba(43, 48, 64, 0.16)';
    ctx.beginPath();
    ctx.ellipse(x, y, 11, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    if (p.data.kind === 'gateway') {
      ctx.fillStyle = 'rgba(94, 242, 196, 0.14)';
      ctx.beginPath();
      ctx.ellipse(x, y, 16, 7, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const hip = y - 11 - bob;

    if (!desk) {
      // legs
      ctx.fillStyle = p.pants;
      rr(x - 6, hip, 5, 11 - step * 2, 2);
      ctx.fill();
      rr(x + 1, hip, 5, 11 + step * 2, 2);
      ctx.fill();
      // shoes
      ctx.fillStyle = '#232936';
      rr(x - 7, y - 2 - Math.max(0, step) * 2, 7, 3, 1.5);
      ctx.fill();
      rr(x + 1, y - 2 + Math.min(0, step) * 2, 7, 3, 1.5);
      ctx.fill();
    }

    // body
    rr(x - 8, hip - 13, 16, 15, 5);
    ctx.fillStyle = p.shirt;
    ctx.fill();
    // collar
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    rr(x - 4, hip - 12, 8, 4, 2);
    ctx.fill();

    // arms
    ctx.fillStyle = p.shirt;
    if (desk) {
      rr(x - 11, hip - 8 + typing * 1.5, 4, 8, 2);
      ctx.fill();
      rr(x + 7, hip - 8 - typing * 1.5, 4, 8, 2);
      ctx.fill();
      // keyboard
      ctx.fillStyle = '#2b3040';
      rr(x - 8, hip - 2, 16, 4, 1);
      ctx.fill();
    } else {
      const swing = walking ? step * 2.5 : 0;
      rr(x - 11, hip - 10 + swing, 4, 10, 2);
      ctx.fill();
      rr(x + 7, hip - 10 - swing, 4, 10, 2);
      ctx.fill();
      // hands
      ctx.fillStyle = p.skin;
      rr(x - 11, hip, 4, 3, 1.5);
      ctx.fill();
      rr(x + 7, hip, 4, 3, 1.5);
      ctx.fill();
    }

    // head
    const hy = hip - 20;
    ctx.fillStyle = p.skin;
    ctx.beginPath();
    ctx.arc(x, hy, 7, 0, Math.PI * 2);
    ctx.fill();

    // hair
    ctx.fillStyle = p.hair;
    ctx.beginPath();
    ctx.arc(x, hy - 1.5, 7.2, Math.PI, Math.PI * 2);
    ctx.fill();
    rr(x - 7.5, hy - 3, 15, 4, 2);
    ctx.fill();
    if ((hash(p.id) & 3) === 0) {
      // side part
      rr(x - 8, hy - 2, 4, 7, 2);
      ctx.fill();
    }

    // face
    const blink = Math.sin(Date.now() / 700 + hash(p.id)) > 0.97;
    ctx.fillStyle = '#2b3040';
    if (blink) {
      ctx.fillRect(x - 4, hy + 1, 3, 1);
      ctx.fillRect(x + 1, hy + 1, 3, 1);
    } else {
      ctx.fillRect(x - 4, hy, 2, 2.5);
      ctx.fillRect(x + 2, hy, 2, 2.5);
    }
    if (p.state === 'working') {
      ctx.fillStyle = 'rgba(224, 138, 109, 0.5)';
      ctx.fillRect(x - 3, hy + 4, 6, 1.5);
    }

    drawHat(p, x, hy);

    // headset for the gateway
    if (p.data.kind === 'gateway') {
      ctx.strokeStyle = '#2b3040';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(x, hy - 1, 8.5, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.fillStyle = '#2b3040';
      rr(x - 9.5, hy - 3, 3, 5, 1.5);
      ctx.fill();
    }
  }

  function drawHat(p, x, hy) {
    const r = p.runtime;
    if (!r) return;
    const c = r.color || '#5ef2c4';
    if (r.id === 'claude') {
      // beret
      ctx.fillStyle = '#d97757';
      ctx.beginPath();
      ctx.ellipse(x - 1, hy - 6.5, 8, 3.4, -0.16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(x + 4, hy - 9, 2, 2);
    } else if (r.id === 'opencode') {
      // terminal visor
      rr(x - 7.5, hy - 2, 15, 5.5, 2);
      ctx.fillStyle = '#1d222c';
      ctx.fill();
      ctx.fillStyle = c;
      ctx.fillRect(x - 5, hy - 0.5, 4, 1.4);
      ctx.fillRect(x + 1, hy - 0.5, 4, 1.4);
    } else if (r.id === 'pi') {
      // propeller cap
      ctx.fillStyle = '#7fa88b';
      ctx.beginPath();
      ctx.arc(x, hy - 5.5, 6.4, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(x - 6.5, hy - 6.5, 13, 1.6);
      const spin = Math.sin(Date.now() / 110) * 4.5;
      ctx.strokeStyle = '#e3b45c';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x - spin, hy - 10);
      ctx.lineTo(x + spin, hy - 10);
      ctx.stroke();
      ctx.fillStyle = '#e3b45c';
      ctx.beginPath();
      ctx.arc(x, hy - 10, 1.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (r.id === 'hermes') {
      // little antenna
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + 4, hy - 6);
      ctx.lineTo(x + 6.5, hy - 10.5);
      ctx.stroke();
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x + 6.5, hy - 11, 1.7, 0, Math.PI * 2);
      ctx.fill();
    } else if (r.id === 'orca') {
      // dorsal fin + spout
      ctx.fillStyle = '#2b3040';
      ctx.beginPath();
      ctx.moveTo(x - 2, hy - 6);
      ctx.quadraticCurveTo(x + 2, hy - 12.5, x + 5.5, hy - 6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x - 5, hy - 9);
      ctx.quadraticCurveTo(x - 8, hy - 12, x - 6, hy - 14.5);
      ctx.moveTo(x - 7.5, hy - 12.5);
      ctx.lineTo(x - 9.5, hy - 15);
      ctx.stroke();
    }
  }

  function drawNameTag(p) {
    const sitting = p.sitting === 'sofa';
    const x = Math.round(p.x);
    const y = Math.round(p.y + (sitting ? -34 : 0));
    const name = truncate((p.data.kind === 'subagent' ? '↳ ' : '') + (p.data.name || 'agent'), 20);
    const dot = STATE_COLOR[p.state] || STATE_COLOR.idle;

    ctx.font = '600 11px "SF Mono", ui-monospace, Menlo, Consolas, monospace';
    const tw = ctx.measureText(name).width;
    const w = tw + 22;
    const h = 17;
    const bx = clamp(x - w / 2, 6, W - w - 6);
    const by = y + 7;

    rr(bx, by, w, h, 8.5);
    ctx.fillStyle = 'rgba(18, 23, 32, 0.84)';
    ctx.fill();
    if (p.runtime) {
      ctx.save();
      rr(bx, by, w, h, 8.5);
      ctx.clip();
      ctx.fillStyle = p.runtime.color || '#5ef2c4';
      ctx.fillRect(bx, by, 3.5, h);
      ctx.restore();
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(bx + 9, by + h / 2, 2.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e9f1ea';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, bx + 15, by + h / 2 + 0.5);

    if (p.state === 'working') {
      const glow = 0.25 + Math.sin(Date.now() / 400) * 0.12;
      ctx.strokeStyle = 'rgba(94, 242, 196, ' + glow + ')';
      ctx.lineWidth = 2;
      rr(bx, by, w, h, 8.5);
      ctx.stroke();
    }
  }

  function wrap(ctx2, text, maxW, maxLines) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let cur = '';
    for (let i = 0; i < words.length; i++) {
      const test = cur ? cur + ' ' + words[i] : words[i];
      if (ctx2.measureText(test).width > maxW && cur) {
        lines.push(cur);
        cur = words[i];
        if (lines.length === maxLines) break;
      } else {
        cur = test;
      }
    }
    if (lines.length < maxLines && cur) lines.push(cur);
    if (words.join(' ').length > lines.join(' ').length) {
      const last = lines[lines.length - 1] || '';
      lines[lines.length - 1] = truncate(last + '…', Math.max(4, last.length + 1));
    }
    return lines;
  }

  function drawBubble(p) {
    if (!p.bubble || Date.now() > p.bubbleUntil) return;
    const sitting = p.sitting === 'sofa';
    const x = Math.round(p.x);
    const y = Math.round(p.y + (sitting ? -34 : 0));

    ctx.font = '11px "SF Mono", ui-monospace, Menlo, Consolas, monospace';
    const lines = wrap(ctx, p.bubble, 168, 2);
    if (!lines.length) return;
    let tw = 0;
    lines.forEach((l) => (tw = Math.max(tw, ctx.measureText(l).width)));
    const w = tw + 16;
    const h = lines.length * 14 + 9;
    const bx = clamp(x - w / 2, 6, W - w - 6);
    const by = y - 46 - h;

    rr(bx, by, w, h, 7);
    ctx.fillStyle = 'rgba(248, 245, 236, 0.96)';
    ctx.fill();
    ctx.strokeStyle = STATE_COLOR[p.state] || '#9aa4b2';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // tail
    ctx.fillStyle = 'rgba(248, 245, 236, 0.96)';
    ctx.beginPath();
    ctx.moveTo(x - 5, by + h - 1);
    ctx.lineTo(x, by + h + 6);
    ctx.lineTo(x + 5, by + h - 1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#2b3040';
    ctx.textBaseline = 'top';
    lines.forEach((l, i) => ctx.fillText(l, bx + 8, by + 5 + i * 14));
  }

  /* ---------------- frame ---------------- */

  const drawables = [];
  function push(y, fn) {
    drawables.push({ y, fn });
  }

  function draw(t) {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = '#0a0d13';
    ctx.fillRect(0, 0, view.cw, view.ch);

    ctx.setTransform(
      view.dpr * view.s, 0, 0, view.dpr * view.s,
      view.dpr * view.ox, view.dpr * view.oy
    );

    drawBackdrop();
    drawWalls(t);
    drawFloor(t);

    drawables.length = 0;

    DESKS.forEach((d, i) => push(d.y + 60, () => drawDesk(d, i)));
    push(TABLE.y + TABLE.h, () => drawTable(t));
    push(SOFA.y + SOFA.h, () => drawSofa(t));
    push(COFFEE.y + COFFEE.h, () => drawCoffeeTable(t));
    push(COUNTER.y + COUNTER.h, () => drawCounter(t));
    push(COOLER.y + COOLER.h, () => drawCooler(t));
    if (activeKind === 'cloud') push(SHELF.y + SHELF.h, () => drawRack(SHELF.x - 1, SHELF.y, t, 1));
    else push(SHELF.y + SHELF.h, () => drawShelf(t));
    push(BOARD.y + BOARD.h, () => drawBoard(t));
    PLANTS.forEach((p) => push(p.y, () => drawPlant(p, t)));
    push(702, () => drawCat(t));

    people.forEach((p) => {
      if (p.dead || p.site !== activeSite) return;
      const depth = p.y + (p.sitting === 'sofa' ? -34 : 0);
      push(depth, () => drawPerson(p));
    });

    drawables.sort((a, b) => a.y - b.y);
    drawables.forEach((d) => d.fn());

    // tags and bubbles always on top
    const order = [];
    people.forEach((p) => {
      if (!p.dead && p.site === activeSite) order.push(p);
    });
    order.sort((a, b) => a.y - b.y);
    order.forEach((p) => {
      drawNameTag(p);
      drawBubble(p);
    });

    const site = siteMeta.get(activeSite);
    if (site && !site.online) drawOffline(site);
  }

  function drawOffline(site) {
    rr(FLOOR.x, FLOOR.y, FLOOR.w, FLOOR.h, 10);
    ctx.fillStyle = 'rgba(9, 13, 19, 0.58)';
    ctx.fill();

    const cx = FLOOR.x + FLOOR.w / 2;
    const cy = FLOOR.y + FLOOR.h / 2;
    const color = site.color || '#ffb454';

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.font = '600 22px "SF Mono", ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText(String(site.name || site.id).toUpperCase(), cx, cy - 18);

    ctx.fillStyle = '#c7d3df';
    ctx.font = '12px "SF Mono", ui-monospace, Menlo, Consolas, monospace';
    const reason =
      site.error === 'no endpoint'
        ? 'no endpoint configured'
        : site.error && site.error !== 'waiting'
          ? 'offline · ' + site.error
          : 'connecting…';
    ctx.fillText(reason, cx, cy + 12);

    ctx.fillStyle = '#6f8296';
    ctx.font = '10px "SF Mono", ui-monospace, Menlo, Consolas, monospace';
    const hint = site.error === 'no endpoint' ? 'add a url in bridge/sources.json' : 'run bridge/peer.js on that machine';
    ctx.fillText(hint, cx, cy + 34);
    ctx.textAlign = 'left';
  }

  let lastT = performance.now();
  let cardTick = 0;

  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    const t = now / 1000;

    people.forEach((p) => p.update(dt, t));
    people.forEach((p, id) => {
      if (p.dead) people.delete(id);
    });

    // ambient mode: rotate through the rooms unless someone touched the tabs
    if (sites.length > 1 && Date.now() > manualUntil && Date.now() - activeSince > 25000) {
      const i = sites.findIndex((s) => s.id === activeSite);
      selectSite(sites[(i + 1) % sites.length].id, false, 1);
    }

    draw(t);

    cardTick += dt;
    if (openId && cardTick > 2) {
      cardTick = 0;
      renderCard();
    }

    requestAnimationFrame(frame);
  }

  /* ---------------- boot ---------------- */

  window.addEventListener('error', (e) => {
    const el = $('#offline');
    el.hidden = false;
    el.textContent = 'js error: ' + e.message;
  });

  connEl.dataset.state = 'connecting';
  connect();
  requestAnimationFrame(frame);
})();
