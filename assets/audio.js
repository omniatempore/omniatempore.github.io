// Soundtrack: each section can name an audio file; tracks crossfade as you scroll between sections.
// Uses Web Audio buffers (seamless loops, works on iPhone after a single tap) and remembers where
// each song was so coming back to a chapter resumes it. Only a few decoded songs are kept in memory.

// Changing sections: the old song slowly melts away (it fades and its treble rolls off, as if a door were
// closing on it) while the new one blooms in the same way. Equal-power curves keep the loudness steady,
// and a short settle delay means scrolling quickly past a section doesn't make the music lurch.
const FADE_IN = 4.5, FADE_OUT = 4, SETTLE = 700, KEEP = 3;
const OPEN = 18000, MUFFLED = 520;
const LOOP_FADE = 4;   // seconds over which a song's ending melts into its own beginning

// Make a song loop without a seam, whatever the file (MP3s carry a little silence at each end, and most songs
// simply stop). Silence is trimmed from both ends, then the opening is blended in underneath the last few
// seconds, so when the ending arrives the song is already starting again and playback hops to just after the
// blend. The first time through, the opening is heard clean.
function seamless(buf) {
  const sr = buf.sampleRate, n = buf.length, chans = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
  const quiet = (i) => chans.every((d) => Math.abs(d[i]) < 0.003);
  let lead = 0, end = n;
  const maxTrim = Math.min(n >> 2, sr * 8);
  while (lead < maxTrim && quiet(lead)) lead++;
  while (end > n - maxTrim && quiet(end - 1)) end--;
  const x = Math.floor(Math.min(LOOP_FADE * sr, (end - lead) * 0.15));
  if (x > sr / 4) {
    for (const d of chans) {
      for (let i = 0; i < x; i++) {
        const k = i / x * Math.PI / 2;   // equal-power: loudness stays level through the blend
        d[end - x + i] = d[end - x + i] * Math.cos(k) + d[lead + i] * Math.sin(k);
      }
    }
  }
  return { first: lead / sr, from: (lead + Math.max(0, x)) / sr, to: end / sr };
}

export class Soundtrack {
  constructor(vault, button) {
    this.vault = vault;
    this.btn = button;
    this.ctx = null;
    this.tracks = new Map();
    this.glides = new WeakMap();
    this.zone = null;
    this.cur = null;
    this.token = 0;
    this.ducked = false;
    this.muted = localStorage.getItem('os.muted') === '1';
    this.volume = 0.85;

    button.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.ctx) { this.prime(); this.setMuted(false); return; }
      this.setMuted(!this.muted);
    });
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend();
      else this.ctx.resume();
    });
    this.paint();
  }

  // Must run inside a user gesture (click / keypress) the first time.
  prime() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = this.level();
    this.master.connect(ctx.destination);
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, 22050);
    silent.connect(ctx.destination);
    silent.start(0);
    ctx.resume();
    this.paint();
    if (this.zone) this.play(this.zone);
  }

  // Before any gesture (e.g. refreshed page) — wait for the first tap/key, then start.
  primeOnFirstGesture() {
    const go = () => {
      ['pointerdown', 'keydown', 'touchend'].forEach((t) => removeEventListener(t, go, true));
      this.prime();
    };
    ['pointerdown', 'keydown', 'touchend'].forEach((t) => addEventListener(t, go, true));
  }

  level() { return this.muted ? 0 : this.ducked ? this.volume * 0.15 : this.volume; }

  ramp(gain, to, secs) {
    const now = this.ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(to, now + secs);
  }

  // Glide an AudioParam to `to` along a smooth curve (equal-power for gains, exponential for filter
  // frequencies), starting from wherever it is now, even if it's halfway through another glide.
  glide(param, to, secs, kind = 'gain') {
    let now = this.ctx.currentTime, from = param.value;
    const prev = this.glides.get(param);
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
    else if (prev && prev.end > now) { now = prev.end; from = prev.to; }  // Firefox: queue after the glide in progress
    else param.cancelScheduledValues(now);
    this.glides.set(param, { end: now + secs, to });
    const n = 96, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      c[i] = kind === 'freq'
        ? from * Math.pow(to / from, x)
        : from + (to - from) * (to > from ? Math.sin(x * Math.PI / 2) : 1 - Math.cos(x * Math.PI / 2));
    }
    try { param.setValueCurveAtTime(c, now, secs); }
    catch { try { param.setValueAtTime(from, now); param.linearRampToValueAtTime(to, now + secs); } catch { /* keep the old glide */ } }
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem('os.muted', m ? '1' : '0');
    if (this.ctx) { this.ctx.resume(); this.ramp(this.master.gain, this.level(), 0.6); }
    this.paint();
  }

  duck(on) {
    this.ducked = on;
    if (this.ctx) this.ramp(this.master.gain, this.level(), 0.5);
  }

  paint() {
    const b = this.btn;
    b.classList.toggle('muted', this.muted);
    b.classList.toggle('waiting', !this.ctx && !this.muted);
    b.classList.toggle('playing', !!this.ctx && !this.muted && !!this.zone);
    const t = this.zone && this.titles && this.titles[this.zone];
    b.setAttribute('aria-label', this.muted ? 'Turn sound on' : 'Turn sound off');
    b.title = !this.ctx && !this.muted ? 'Tap for sound' : (t ? `♪ ${t}` : 'Sound');
  }

  // Called by the scroll tracker with the active section's audio (string path or {src,title}).
  setZone(audio) {
    const path = audio ? (typeof audio === 'string' ? audio : audio.src) : null;
    if (audio && typeof audio === 'object' && audio.title) (this.titles ||= {})[path] = audio.title;
    if (path === this.zone) return;
    this.zone = path;
    this.paint();
    clearTimeout(this.settle);
    if (this.ctx) {
      if (!this.cur) this.play(path);
      else this.settle = setTimeout(() => { if (this.zone === path) this.play(path); }, SETTLE);
    }
    else if (path) this.vault.blob(path).catch(() => {});
  }

  prefetch(audio) {
    const path = audio ? (typeof audio === 'string' ? audio : audio.src) : null;
    if (!path) return;
    if (this.ctx) this.buffer(path).catch(() => {});
    else this.vault.blob(path).catch(() => {});
  }

  buffer(path) {
    let t = this.tracks.get(path);
    if (!t) { t = { path, p: null, buf: null, offset: 0 }; this.tracks.set(path, t); }
    t.used = performance.now();
    if (!t.p) {
      t.p = this.vault.blob(path)
        .then((b) => b.arrayBuffer())
        .then((ab) => new Promise((res, rej) => this.ctx.decodeAudioData(ab, res, rej)))
        .then((buf) => { t.loop = seamless(buf); t.buf = buf; this.evict(); return buf; });
      t.p.catch(() => { t.p = null; });
    }
    return t.p;
  }

  evict() {
    const loaded = [...this.tracks.values()].filter((t) => t.buf && (!this.cur || t.path !== this.cur.path));
    loaded.sort((a, b) => a.used - b.used);
    while (loaded.length > KEEP - 1) { const t = loaded.shift(); t.buf = null; t.p = null; }
  }

  async play(path) {
    const ctx = this.ctx;
    const token = ++this.token;
    const prev = this.cur;
    if (prev && prev.path === path) return;
    if (prev) {
      const t = this.tracks.get(prev.path);
      if (t) {   // remember where the song is, to resume it there later
        const at = prev.off + ctx.currentTime + FADE_OUT / 2 - prev.startedAt, { from, to } = prev.loop;
        t.offset = at < to ? at : from + (at - to) % (to - from);
      }
      this.glide(prev.gain.gain, 0, FADE_OUT);
      this.glide(prev.lp.frequency, MUFFLED, FADE_OUT, 'freq');
      prev.src.stop(ctx.currentTime + FADE_OUT + 0.1);
      this.cur = null;
    }
    if (!path) return;
    let buf;
    try { buf = await this.buffer(path); } catch { return; }
    if (token !== this.token) return;
    const t = this.tracks.get(path);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = t.loop.from;
    src.loopEnd = t.loop.to;
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = prev ? MUFFLED * 1.6 : OPEN;
    src.connect(lp).connect(g).connect(this.master);
    const off = t.offset && t.offset < t.loop.to ? t.offset : t.loop.first;
    src.start(ctx.currentTime, off);
    const fin = prev ? FADE_IN : 2.2;
    this.glide(g.gain, 1, fin);
    if (prev) this.glide(lp.frequency, OPEN, fin * 0.85, 'freq');
    this.cur = { path, src, gain: g, lp, startedAt: ctx.currentTime, off, loop: t.loop };
    this.paint();
  }
}
