'use strict';

const $ = (s) => document.querySelector(s);

// surface runtime errors on the device ticker
window.addEventListener('error', (e) => {
  const msg = `JS ERR: ${e.message} @ ${e.lineno}:${e.colno}`;
  const ticker = document.querySelector('#ticker');
  if (ticker) ticker.textContent = msg;
});

/* ---------------- utils ---------------- */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmtInt = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e4) return Math.round(n / 1e3) + 'k';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.round(n));
}

function fmtDur(ms) {
  if (ms == null) return '–';
  const s = ms / 1000;
  if (s < 1) return Math.round(ms) + 'ms';
  if (s < 60) return (s < 10 ? s.toFixed(1) : Math.round(s)) + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ' + String(Math.round(s % 60)).padStart(2, '0') + 's';
  return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
}

function timeAgo(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}

/* ---------------- audio: synthesized desi meme stingers ---------------- */

class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = localStorage.getItem('hud-muted') === '1';
    this.last = 0;
    document.addEventListener('pointerdown', () => this.unlock(), { passive: true });
    if (!this.muted) this.unlock();
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem('hud-muted', m ? '1' : '0');
  }

  toggle() {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
      this.bell(880);
    }
    return this.muted;
  }

  ok() {
    return !!this.ctx && this.ctx.state === 'running' && !this.muted;
  }

  tone({ freq, dur = 0.2, type = 'sine', gain = 0.08, slideTo, delay = 0, vibrato = 0, vibratoRate = 6, filter }) {
    if (!this.ok()) return;
    const c = this.ctx;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    if (vibrato) {
      const lfo = c.createOscillator();
      const lg = c.createGain();
      lfo.frequency.value = vibratoRate;
      lg.gain.value = vibrato;
      lfo.connect(lg).connect(o.frequency);
      lfo.start(t0);
      lfo.stop(t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = o;
    if (filter) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      o.connect(f);
      node = f;
    }
    node.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  noise(dur = 0.08, gain = 0.05, freq = 900, delay = 0) {
    if (!this.ok()) return;
    const c = this.ctx;
    const t0 = c.currentTime + delay;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 1.2;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(this.master);
    src.start(t0);
  }

  tabla(delay = 0, pitch = 180) {
    this.tone({ freq: pitch, slideTo: pitch * 0.55, dur: 0.18, gain: 0.16, delay });
    this.noise(0.05, 0.04, 900, delay);
  }

  dhol(delay = 0) {
    this.tone({ freq: 95, slideTo: 52, dur: 0.3, gain: 0.26, delay });
    this.noise(0.12, 0.09, 320, delay);
  }

  sitar(freq, delay = 0, dur = 0.45) {
    this.tone({ freq, dur, type: 'sawtooth', gain: 0.05, delay, filter: 1800 });
    this.tone({ freq: freq * 1.006, dur: dur * 0.9, type: 'triangle', gain: 0.04, delay, filter: 1200 });
  }

  shehnai(freq, delay = 0, dur = 0.3) {
    this.tone({ freq, dur, type: 'sawtooth', gain: 0.045, delay, vibrato: 6, vibratoRate: 7, filter: 2600 });
  }

  bell(freq = 1320, delay = 0) {
    this.tone({ freq, dur: 1.2, gain: 0.07, delay });
    this.tone({ freq: freq * 2.7, dur: 0.9, gain: 0.026, delay });
    this.tone({ freq: freq * 5.1, dur: 0.6, gain: 0.012, delay });
  }

  horn(delay = 0) {
    this.tone({ freq: 520, dur: 0.12, type: 'square', gain: 0.03, delay });
    this.tone({ freq: 640, dur: 0.12, type: 'square', gain: 0.026, delay: delay + 0.16 });
  }

  trring(delay = 0) {
    for (let i = 0; i < 6; i++) this.tone({ freq: 2100, dur: 0.06, gain: 0.045, delay: delay + i * 0.09 });
  }

  wahwah(delay = 0) {
    [392, 370, 349, 330].forEach((f, i) => {
      this.tone({ freq: f, slideTo: f * 0.94, dur: 0.28, type: 'sawtooth', gain: 0.04, delay: delay + i * 0.22, vibrato: 8, vibratoRate: 9, filter: 900 });
    });
  }

  cue(kind) {
    const now = performance.now();
    if (kind !== 'celebrate' && kind !== 'offline' && now - this.last < 500) return;
    this.last = now;
    if (kind === 'start') { this.horn(); this.tabla(0.3); }
    else if (kind === 'tool') this.tabla(0, 240);
    else if (kind === 'celebrate') {
      this.dhol();
      this.shehnai(523.25, 0.05);
      this.shehnai(659.25, 0.25);
      this.shehnai(783.99, 0.45);
      this.bell(1046, 0.6);
    } else if (kind === 'fail') { this.wahwah(); this.tabla(0.6, 120); }
    else if (kind === 'offline') this.trring();
    else if (kind === 'online') this.bell(880);
  }
}

const sfx = new Sfx();

/* ---------------- fx layer (dust + confetti) ---------------- */

class Fx {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.dust = [];
    this.bits = [];
    this.resize();
    addEventListener('resize', () => this.resize());
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  resize() {
    this.w = this.c.width = innerWidth;
    this.h = this.c.height = innerHeight;
    const n = Math.round((this.w * this.h) / 26000);
    this.dust = Array.from({ length: n }, () => ({
      x: Math.random() * this.w,
      y: Math.random() * this.h,
      s: Math.random() < 0.82 ? 1 : 2,
      vy: 3 + Math.random() * 9,
      vx: -2 + Math.random() * 4,
      a: 0.04 + Math.random() * 0.14,
    }));
  }

  burst(n = 130) {
    const colors = ['#5ef2c4', '#ffb454', '#ff6bd6', '#7ad8ff', '#f2efe3'];
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 90 + Math.random() * 420;
      this.bits.push({
        x: this.w * 0.36 + (Math.random() - 0.5) * 90,
        y: this.h * 0.42 + (Math.random() - 0.5) * 90,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 160,
        g: 520 + Math.random() * 260,
        w: 2 + Math.floor(Math.random() * 4),
        h: 2 + Math.floor(Math.random() * 4),
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 12,
        life: 1.4 + Math.random() * 1.1,
        age: 0,
        color: colors[(Math.random() * colors.length) | 0],
      });
    }
  }

  loop(t) {
    const dt = Math.min(0.05, (t - this.last) / 1000);
    this.last = t;
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);

    for (const d of this.dust) {
      d.y += d.vy * dt;
      d.x += d.vx * dt;
      if (d.y > h + 4) { d.y = -4; d.x = Math.random() * w; }
      if (d.x < -4) d.x = w + 4;
      if (d.x > w + 4) d.x = -4;
      ctx.globalAlpha = d.a;
      ctx.fillStyle = '#9fe8d2';
      ctx.fillRect(d.x | 0, d.y | 0, d.s, d.s);
    }
    ctx.globalAlpha = 1;

    this.bits = this.bits.filter((p) => p.age < p.life);
    for (const p of this.bits) {
      p.age += dt;
      p.vy += p.g * dt;
      p.vx *= 0.995;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      const fade = clamp(1 - p.age / p.life, 0, 1);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = fade;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame((tt) => this.loop(tt));
  }
}

/* ---------------- the character ---------------- */

class Pet {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = 105;
    this.H = 105;
    this.buf = document.createElement('canvas');
    this.buf.width = this.W;
    this.buf.height = this.H;
    this.b = this.buf.getContext('2d');
    this.mode = 'idle';
    this.modeUntil = 0;
    this.jumpStart = 0;

    // the portrait is processed as pixels at display resolution
    this.fw = 79;
    this.fh = 82;
    this.face = document.createElement('canvas');
    this.face.width = this.fw;
    this.face.height = this.fh;
    this.fctx = this.face.getContext('2d');

    this.ready = false;
    this.img = new Image();
    this.img.onload = () => this.prepare();
    this.img.src = 'hk-pixels.png';

    this.ctx.imageSmoothingEnabled = false;
    requestAnimationFrame((t) => this.loop(t));
  }

  prepare() {
    const f = this.fctx;
    f.imageSmoothingEnabled = true;
    f.clearRect(0, 0, this.fw, this.fh);
    const w = Math.round(this.fh * (this.img.naturalWidth / this.img.naturalHeight));
    f.drawImage(this.img, Math.round((this.fw - w) / 2), 0, w, this.fh);

    this.imgData = f.getImageData(0, 0, this.fw, this.fh);
    this.base = new Uint8ClampedArray(this.imgData.data);
    this.work = new Uint8ClampedArray(this.base.length);
    this.analyze();
    this.ready = true;
  }

  analyze() {
    const W = this.fw;
    const H = this.fh;
    const d = this.base;
    this.skinTop = new Array(W).fill(H);
    this.hairMask = new Uint8Array(W * H);

    let minX = W;
    let maxX = -1;
    let minY = H;
    let maxY = -1;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sn = 0;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        const a = d[i + 3];
        if (a < 40) continue;
        const skin = r > 120 && g > 50 && g < 170 && b < 130 && r > g + 40;
        if (skin) {
          if (y < this.skinTop[x]) this.skinTop[x] = y;
          sr += r; sg += g; sb += b; sn++;
        }
        if (y > H * 0.5 && r > 185 && g > 185 && b > 185) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        const a = d[i + 3];
        if (a < 40) continue;
        if (r < 130 && g < 130 && b < 130 && y < this.skinTop[x] - 1) this.hairMask[y * W + x] = 1;
      }
    }

    this.skinRGB = sn ? [Math.round(sr / sn), Math.round(sg / sn), Math.round(sb / sn)] : [217, 122, 75];

    this.mouth = maxX >= 0
      ? {
          x: Math.max(0, minX - 2),
          y: Math.max(0, minY - 2),
          w: Math.min(this.fw, maxX - minX + 5),
          h: Math.min(this.fh, maxY - minY + 5),
        }
      : null;

    let hc = [23, 20, 20];
    for (let i = 0; i < this.hairMask.length; i++) {
      if (this.hairMask[i]) { hc = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]; break; }
    }
    this.hairRGB = hc;
  }

  setMode(m) {
    const now = performance.now();
    if (m === this.mode && m !== 'celebrate' && m !== 'error') return;
    this.mode = m;
    if (m === 'celebrate') { this.modeUntil = now + 4200; this.jumpStart = now; }
    else if (m === 'error') { this.modeUntil = now + 3600; }
    else this.modeUntil = 0;
  }

  loop(t) {
    if (this.modeUntil && t > this.modeUntil) {
      this.mode = 'idle';
      this.modeUntil = 0;
    }
    this.draw(t);
    requestAnimationFrame((tt) => this.loop(tt));
  }

  applyEffects(t) {
    const W = this.fw;
    const H = this.fh;
    const out = this.work;
    const mode = this.mode;
    out.set(this.base);

    // hair sways: shift dark pixels above the skin line, leaving glasses/beard alone
    const amp = mode === 'working' ? 2 : mode === 'celebrate' ? 2.5 : mode === 'offline' || mode === 'error' ? 1 : 1.5;
    const speed = mode === 'working' ? 380 : mode === 'celebrate' ? 200 : mode === 'offline' ? 1000 : 700;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!this.hairMask[y * W + x]) continue;
        const dx = Math.round(amp * Math.sin(t / speed + y * 0.16 + x * 0.05));
        const sx = x - dx;
        if (sx < 0 || sx >= W || !this.hairMask[y * W + sx]) continue;
        const i = (y * W + x) * 4;
        const s = (y * W + sx) * 4;
        out[i] = this.base[s];
        out[i + 1] = this.base[s + 1];
        out[i + 2] = this.base[s + 2];
        out[i + 3] = this.base[s + 3];
      }
    }

    // expressions repainted over the mouth
    if (this.mouth && (mode === 'offline' || mode === 'error' || mode === 'sleep')) {
      const m = this.mouth;
      const [sr, sg, sb] = this.skinRGB;
      for (let y = m.y; y < m.y + m.h && y < H; y++) {
        for (let x = m.x; x < m.x + m.w && x < W; x++) {
          const i = (y * W + x) * 4;
          out[i] = sr; out[i + 1] = sg; out[i + 2] = sb; out[i + 3] = 255;
        }
      }
      const [hr, hg, hb] = this.hairRGB;
      const baseY = m.y + Math.round(m.h * 0.4);
      for (let i = 0; i < m.w; i++) {
        const p = m.w > 1 ? i / (m.w - 1) : 0.5;
        const yy = mode === 'sleep' ? baseY : baseY + Math.round(Math.abs(p - 0.5) * 2 * 3);
        const xx = m.x + i;
        const j = (clamp(yy, 0, H - 1) * W + xx) * 4;
        out[j] = hr; out[j + 1] = hg; out[j + 2] = hb; out[j + 3] = 255;
        const j2 = (clamp(yy + 1, 0, H - 1) * W + xx) * 4;
        out[j2] = hr; out[j2 + 1] = hg; out[j2 + 2] = hb; out[j2 + 3] = 255;
      }
    }

    // a tear when the bridge connection is down
    if (mode === 'offline' && this.mouth) {
      const p = (t / 1000) % 1;
      const tx = Math.max(0, this.mouth.x - 4);
      const ty = this.mouth.y - 8 + Math.round(p * 16);
      const a = Math.round(220 * (1 - p));
      for (let k = 0; k < 3; k++) {
        const yy = clamp(ty + k, 0, H - 1);
        const i = (yy * W + tx) * 4;
        out[i] = 140; out[i + 1] = 205; out[i + 2] = 255; out[i + 3] = a;
      }
    }

    this.imgData.data.set(out);
    this.fctx.putImageData(this.imgData, 0, 0);
  }

  draw(t) {
    const b = this.b;
    const W = this.W;
    const cx = 52;
    b.clearRect(0, 0, W, this.H);

    if (this.ready) this.applyEffects(t);

    const mode = this.mode;
    let lift = 0;
    let tilt = 0;
    let shakeX = 0;

    if (mode === 'idle') {
      lift = Math.sin(t / 700) * 1.5;
      tilt = Math.sin(t / 1100) * 0.02;
    } else if (mode === 'sleep') {
      lift = Math.sin(t / 1300) * 1;
      tilt = 0.08;
    } else if (mode === 'working') {
      lift = -Math.abs(Math.sin(t / 130)) * 2;
      tilt = -0.06;
    } else if (mode === 'celebrate') {
      const p = ((t - this.jumpStart) % 640) / 640;
      lift = -Math.abs(Math.sin(p * Math.PI)) * 10;
      tilt = Math.sin(p * Math.PI * 4) * 0.08;
    } else if (mode === 'error') {
      shakeX = Math.round(Math.sin(t / 28) * 3);
    } else if (mode === 'offline') {
      lift = Math.sin(t / 900) * 1;
      tilt = 0.1;
    }

    const pal = {
      idle:      { accent: '#5ef2c4' },
      working:   { accent: '#ffb454' },
      celebrate: { accent: '#ff6bd6' },
      error:     { accent: '#ff5d5d' },
      offline:   { accent: '#ff5d5d' },
      sleep:     { accent: '#5a7080' },
    }[mode] || { accent: '#5ef2c4' };

    const cy = 52 + lift;
    const anchorY = Math.round(cy + this.fh / 2);

    b.save();
    b.translate(shakeX, 0);

    // floor shadow
    const shrink = clamp(1 + lift / 40, 0.5, 1);
    const sw = Math.round(26 * shrink);
    b.fillStyle = 'rgba(0,0,0,0.4)';
    b.fillRect(cx - sw, 96, sw * 2, 2);
    b.fillRect(cx - sw + 5, 94, sw * 2 - 10, 2);

    // the portrait
    b.save();
    b.translate(cx, anchorY);
    b.rotate(tilt);
    if (this.ready) b.drawImage(this.face, -Math.round(this.fw / 2), -this.fh, this.fw, this.fh);
    b.restore();

    // working: thought dots
    if (mode === 'working') {
      const dots = [[cx + 36, 92, 3], [cx + 41, 86, 4], [cx + 47, 79, 6]];
      b.fillStyle = '#dfe9e3';
      dots.forEach(([x, y, s], i) => {
        b.globalAlpha = 0.35 + 0.6 * (0.5 + 0.5 * Math.sin(t / 300 - i * 0.9));
        b.fillRect(x, y, s, s);
      });
      b.globalAlpha = 1;
    }

    // sleep: zzz
    if (mode === 'sleep') {
      b.fillStyle = '#9fb4c2';
      for (let i = 0; i < 3; i++) {
        const p = ((t / 1600) + i / 3) % 1;
        b.globalAlpha = Math.sin(p * Math.PI) * 0.8;
        this.drawZ(cx + 26 + Math.round(p * 10), 38 - Math.round(p * 26), 4 + (i % 2));
      }
      b.globalAlpha = 1;
    }

    // celebrate: sparkles
    if (mode === 'celebrate') {
      b.fillStyle = pal.accent;
      for (let i = 0; i < 5; i++) {
        const a = t / 200 + i * 1.7;
        const x = Math.round(cx + Math.cos(a) * 38);
        const y = Math.round(cy + Math.sin(a * 1.3) * 32);
        b.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(a * 2));
        b.fillRect(x, y, 2, 2);
        b.fillRect(x - 2, y + 1, 6, 1);
        b.fillRect(x + 1, y - 2, 1, 6);
      }
      b.globalAlpha = 1;
    }

    b.restore();

    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, this.c.width, this.c.height);
    ctx.drawImage(this.buf, 0, 0, this.c.width, this.c.height);
  }

  drawZ(x, y, s) {
    const b = this.b;
    b.fillRect(x, y, s, 1);
    for (let i = 0; i < s; i++) b.fillRect(x + s - 1 - i, y + i, 1, 1);
    b.fillRect(x, y + s - 1, s, 1);
  }
}

/* ---------------- bar charts ---------------- */

class Bars {
  constructor(canvas, opts) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = opts || {};
    this.data = [];
    this.active = -1;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const r = this.c.getBoundingClientRect();
    this.c.width = Math.max(1, Math.round(r.width));
    this.c.height = Math.max(1, Math.round(r.height));
    this.draw();
  }

  set(data, active) {
    this.data = data || [];
    this.active = active;
    this.draw();
  }

  draw() {
    const { ctx, c, opts } = this;
    const W = c.width;
    const H = c.height;
    ctx.clearRect(0, 0, W, H);
    const n = this.data.length;
    if (!n) return;
    const max = Math.max(1, ...this.data);
    const gap = n > 16 ? 2 : 3;
    const bw = (W - gap * (n - 1)) / n;
    for (let i = 0; i < n; i++) {
      const v = this.data[i];
      const h = v ? Math.max(4, (v / max) * (H - 6)) : 2;
      const x = Math.round(i * (bw + gap));
      const y = Math.round(H - h);
      const active = i === this.active;
      if (active && opts.showActive) {
        ctx.fillStyle = 'rgba(94,242,196,0.08)';
        ctx.fillRect(x - 1, 0, Math.round(bw) + 2, H);
      }
      ctx.fillStyle = active && opts.showActive ? opts.activeColor : v ? opts.color : opts.zeroColor;
      ctx.fillRect(x, y, Math.max(2, Math.round(bw)), Math.round(h));
    }
    if (opts.baseline) {
      ctx.fillStyle = 'rgba(120,160,180,0.16)';
      ctx.fillRect(0, H - 1, W, 1);
    }
  }
}

/* ---------------- wiring ---------------- */

const els = {
  statusChip: $('#statusChip'),
  statusText: $('#statusText'),
  clock: $('#clock'),
  task: $('#task'),
  progress: $('#progressFill'),
  glow: $('#stageGlow'),
  lSessions: $('#lSessions'),
  lTokens: $('#lTokens'),
  lTools: $('#lTools'),
  lDays: $('#lDays'),
  lifeCaption: $('#lifeCaption'),
  tSessions: $('#tSessions'),
  tTokens: $('#tTokens'),
  tTools: $('#tTools'),
  tMessages: $('#tMessages'),
  todayDate: $('#todayDate'),
  models: $('#models'),
  tools: $('#tools'),
  recent: $('#recent'),
  queueSub: $('#queueSub'),
  ticker: $('#ticker'),
  tickerGlyph: $('#tickerGlyph'),
  banner: $('#banner'),
  conn: $('#conn'),
};

const pet = new Pet($('#pet'));
const fx = new Fx($('#fx'));
const chart = new Bars($('#chart'), {
  color: 'rgba(94,242,196,0.45)',
  activeColor: '#5ef2c4',
  zeroColor: 'rgba(120,160,180,0.14)',
  showActive: true,
  baseline: true,
});
const spark = new Bars($('#spark'), {
  color: 'rgba(94,242,196,0.3)',
  activeColor: '#5ef2c4',
  zeroColor: 'rgba(120,160,180,0.12)',
  showActive: true,
  baseline: false,
});

const GLOW = {
  working: 'radial-gradient(circle, rgba(255,180,84,0.16), transparent 62%)',
  online: 'radial-gradient(circle, rgba(94,242,196,0.14), transparent 62%)',
  offline: 'radial-gradient(circle, rgba(255,93,93,0.16), transparent 62%)',
};

function animateVal(el, to, fmt) {
  const from = Number(el.dataset.v || 0);
  if (from === to) {
    el.textContent = fmt(to);
    return;
  }
  el.dataset.v = to;
  const t0 = performance.now();
  const dur = 550;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(from + (to - from) * e);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
}

let lastTicker = '';
function setTicker(text, glyph) {
  if (text === lastTicker) return;
  lastTicker = text;
  els.ticker.textContent = text;
  els.ticker.style.animation = 'none';
  void els.ticker.offsetWidth;
  els.ticker.style.animation = '';
  if (glyph) els.tickerGlyph.textContent = glyph;
}

const shortModel = (m) => {
  if (!m || m === 'unknown') return 'unknown';
  return m.split('/').pop().replace(/-1017$/, '').replace(/:free$/, '');
};

function renderModels(models) {
  const max = Math.max(1, ...models.map((m) => m.tokens));
  els.models.innerHTML = models
    .slice(0, 3)
    .map(
      (m) => `
      <li>
        <span class="b-name" title="${esc(m.model)}">${esc(shortModel(m.model))}</span>
        <div class="b-bar"><i style="width:${((m.tokens / max) * 100).toFixed(1)}%"></i></div>
        <span class="b-val">${fmtNum(m.tokens)}</span>
      </li>`
    )
    .join('');
}

function renderTools(tools) {
  els.tools.innerHTML = tools
    .slice(0, 4)
    .map((t) => `<span class="chip">${esc(t.name)}<b>${fmtNum(t.n)}</b></span>`)
    .join('');
}

let recentKey = '';
function renderRecent(list) {
  const key = list.slice(0, 4).map((r) => r.id).join('|');
  if (key === recentKey) return;
  recentKey = key;
  if (!list.length) {
    els.recent.innerHTML = '<li class="empty">no sessions recorded yet</li>';
    return;
  }
  els.recent.innerHTML = list
    .slice(0, 4)
    .map(
      (r) => `
      <li>
        <span class="src ${esc(r.source)}">${esc(r.source || 'local')}</span>
        <span class="r-task" title="${esc(r.title)}">${esc(r.title)}</span>
        <span class="r-meta">${timeAgo(r.startedAt)} · ${fmtDur(r.durationMs)} · ${fmtNum(r.tokens)} tok</span>
      </li>`
    )
    .join('');
}

function render(d) {
  const status = d.status || 'offline';
  els.statusChip.dataset.state = status;
  els.statusText.textContent = { working: 'WORKING', online: 'ONLINE', offline: 'OFFLINE' }[status] || status.toUpperCase();
  els.glow.style.background = GLOW[status] || GLOW.offline;

  // task line
  const active = d.active;
  if (d.job) {
    els.task.innerHTML = `${esc(d.job.task)}<span class="dots">…</span>`;
    els.progress.className = 'progress-fill working';
  } else if (status === 'working' && active) {
    els.task.innerHTML = `${esc(active.title)}<span class="dots">…</span>`;
    els.progress.className = 'progress-fill working';
  } else if (status === 'online') {
    els.task.textContent = active ? `last: ${active.title}` : 'hermes online · waiting for work';
    els.progress.className = 'progress-fill';
  } else {
    els.task.textContent = 'hermes offline';
    els.progress.className = 'progress-fill';
  }

  // today
  animateVal(els.tSessions, d.today.sessions, fmtInt);
  animateVal(els.tTokens, d.today.tokens, fmtNum);
  animateVal(els.tTools, d.today.tools, fmtNum);
  animateVal(els.tMessages, d.today.messages, fmtNum);
  els.todayDate.textContent = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();
  chart.set(d.today.hourly, new Date().getHours());

  // lifetime
  const L = d.lifetime || {};
  animateVal(els.lSessions, L.sessions || 0, fmtInt);
  animateVal(els.lTokens, (L.input || 0) + (L.output || 0), fmtNum);
  animateVal(els.lTools, L.tools || 0, fmtNum);
  animateVal(els.lDays, L.days || 0, fmtInt);
  els.lifeCaption.textContent = L.first
    ? `since ${new Date(L.first).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · streak ${L.streak}d · best ${L.bestStreak}d`
    : 'since –';
  spark.set((d.daily || []).map((x) => x.sessions), (d.daily || []).length - 1);

  // collections
  renderModels(d.models || []);
  renderTools(d.tools || []);
  renderRecent(d.recent || []);
  els.queueSub.textContent = d.kanban && d.kanban.ready ? `QUEUE ${d.kanban.ready}` : '';

  // ticker
  const ev = d.events && d.events[0];
  if (ev) {
    const glyph =
      ev.type === 'job.finished' ? '✓'
        : ev.type === 'job.failed' ? '✗'
          : ev.type === 'tool.call' ? '⚙'
            : ev.type === 'job.started' ? '▸'
              : '·';
    setTicker(ev.text, glyph);
  } else {
    const platforms = (d.gateway && d.gateway.platforms) || [];
    setTicker(
      `hermes ${status}${platforms.length ? ' · ' + platforms.join(' · ') : ''}${active ? ' · ' + active.title : ''}`,
      status === 'offline' ? '✗' : '·'
    );
  }
}

function showBanner(title, sub, kind) {
  els.banner.dataset.kind = kind;
  els.banner.innerHTML = `<div class="banner-title">${esc(title)}</div>${sub ? `<div class="banner-sub">${esc(sub)}</div>` : ''}`;
  els.banner.classList.remove('show');
  void els.banner.offsetWidth;
  els.banner.classList.add('show');
  clearTimeout(showBanner._t);
  showBanner._t = setTimeout(() => els.banner.classList.remove('show'), 3000);
}

function celebrate(job) {
  pet.setMode('celebrate');
  fx.burst(150);
  showBanner('JOB COMPLETE', job ? `${fmtDur(job.durationMs)} · ${fmtNum(job.tokens)} tokens` : '', 'ok');
  document.body.classList.remove('shake');
  void document.body.offsetWidth;
  document.body.classList.add('shake');
  setTimeout(() => document.body.classList.remove('shake'), 600);
  sfx.cue('celebrate');
}

function failBig(job) {
  pet.setMode('error');
  showBanner('JOB FAILED', job ? job.task : '', 'err');
  sfx.cue('fail');
}

let seenJob = null;
let lastActiveAt = Date.now();
let prevStatus = null;
let lastEventKey = null;

function onState(d) {
  const now = Date.now();

  if (d.status === 'working') lastActiveAt = now;

  // meme stingers for live events and connection changes
  const ev = d.events && d.events[0];
  if (ev) {
    const key = ev.ts + ':' + ev.type;
    if (key !== lastEventKey) {
      lastEventKey = key;
      if (ev.type === 'job.started') sfx.cue('start');
      else if (ev.type === 'tool.call') sfx.cue('tool');
    }
  }
  if (prevStatus !== d.status) {
    if (d.status === 'offline' && prevStatus && prevStatus !== 'offline') sfx.cue('offline');
    if (d.status === 'online' && prevStatus === 'offline') sfx.cue('online');
    prevStatus = d.status;
  }

  if (d.lastJob && d.lastJob.id + ':' + d.lastJob.endedAt !== seenJob) {
    seenJob = d.lastJob.id + ':' + d.lastJob.endedAt;
    if (now - d.lastJob.endedAt < 15000) {
      if (d.lastJob.status === 'ok') celebrate(d.lastJob);
      else failBig(d.lastJob);
    }
  }

  if (d.status === 'working') pet.setMode('working');
  else if (pet.mode === 'working' || pet.mode === 'offline') pet.setMode('idle');

  render(d);
}

const es = new EventSource('/events');
es.onopen = () => {
  els.conn.classList.remove('off');
  if (pet.mode === 'offline') pet.setMode('idle');
};
es.onerror = () => {
  els.conn.classList.add('off');
  setTicker('bridge offline · retrying…', '!');
  pet.setMode('offline');
};
es.onmessage = (e) => {
  try {
    onState(JSON.parse(e.data));
  } catch {
    /* ignore malformed frame */
  }
};

function tickClock() {
  const d = new Date();
  els.clock.textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
tickClock();
setInterval(tickClock, 1000);

setInterval(() => {
  if (pet.mode === 'idle' && Date.now() - lastActiveAt > 120000) pet.setMode('sleep');
}, 5000);

$('#pet').addEventListener('click', () => {
  pet.setMode('celebrate');
  fx.burst(80);
  sfx.tabla(0, 320);
  sfx.bell(1320, 0.1);
});

const soundBtn = $('#soundBtn');
function renderSound() {
  soundBtn.textContent = sfx.muted ? '✕' : '♪';
  soundBtn.classList.toggle('muted', sfx.muted);
}
soundBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.toggle();
  renderSound();
});
renderSound();
