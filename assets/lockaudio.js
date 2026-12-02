// Sound of the lock screen — all synthesized live with Web Audio (no audio files):
//   • mysterious music: slow dark pads in D minor, a low drone, and sparse celesta notes, in a large echoing hall
//   • a grandfather clock: tick/tock on every real second, a heavier clunk on the minute,
//     and on the hour one gong per hour (1 at 1:00 … 12 at 12:00), following the visitor's own clock
//   • at the black hole: the music stops at once and the ticking slows (time dilation) until it fades to nothing
// Browsers only allow sound after the visitor interacts, so everything starts on the first tap / click / key.

const CHORDS = [            // MIDI notes — Dm(add9) → B♭maj7(♯11) → Gm6 → A7sus(♭9)
  [38, 45, 53, 64],
  [34, 41, 57, 64],
  [31, 38, 46, 52],
  [33, 40, 50, 55, 58],
];
const BELL_NOTES = [74, 77, 79, 81, 82, 84, 86, 89];   // D minor, high register
const CHORD_EVERY = 12;     // seconds per chord
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
// The clock keeps Dallas time (US Central, with daylight saving) wherever the visitor is.
const CENTRAL = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' });
const centralHour = (ms) => parseInt(CENTRAL.format(new Date(ms)), 10) % 24;
const WRONG_CHORDS = [      // soft, dissonant piano clusters
  [50, 51, 56], [47, 48, 53, 59], [49, 50, 55], [45, 46, 52, 57],
];
const rand = (a, b) => a + Math.random() * (b - a);

export class LockAudio {
  constructor(soundtrack, lock) {
    this.st = soundtrack;
    this.lock = lock;
    this.on = false;
    this.stopped = false;
    this.voices = new Set();
    this.musicVoices = new Set();
    this.stats = { ticks: 0, minutes: 0, gongs: 0, notes: 0, chords: 0 };

    // start on the first interaction (iPhone needs a tap/keypress; keep trying until audio is running)
    this.kick = (e) => {
      if (e.target.closest && e.target.closest('.lock-sound')) return;
      this.begin();
    };
    this.events = ['pointerdown', 'touchend', 'keydown', 'click'];
    this.events.forEach((t) => addEventListener(t, this.kick, true));

    const b = this.btn = document.createElement('button');
    b.type = 'button';
    b.className = 'lock-sound';
    b.innerHTML = '<i></i><i></i><i></i>';
    b.addEventListener('click', () => {
      if (!this.on) { this.st.setMuted(false); this.begin(); } else this.st.setMuted(!this.st.muted);
      this.paint();
    });
    lock.append(b);
    this.paint();
  }

  paint() {
    const muted = this.st.muted;
    this.btn.classList.toggle('muted', muted);
    this.btn.classList.toggle('playing', this.on && !muted);
    this.btn.setAttribute('aria-label', muted ? 'Turn sound on' : 'Turn sound off');
    this.btn.title = muted ? 'Sound off' : 'Sound on';
  }

  begin() {
    if (this.stopped) return;
    this.st.prime();
    this.start();
    if (this.ctx && this.ctx.state === 'running') this.events.forEach((t) => removeEventListener(t, this.kick, true));
  }

  start() {
    if (this.on || this.stopped) return;
    const ctx = this.ctx = this.st.ctx;
    if (!ctx) return;
    this.on = true;

    this.out = ctx.createGain();
    this.out.connect(this.st.master);                 // shares the site's mute setting

    // the hall: a long, dark, stereo reverb
    this.verb = ctx.createConvolver();
    this.verb.buffer = this.impulse(4.5);
    const wet = ctx.createGain(); wet.gain.value = 0.85;
    this.verb.connect(wet).connect(this.out);

    this.music = ctx.createGain();
    this.music.gain.setValueAtTime(0, ctx.currentTime);
    this.music.gain.linearRampToValueAtTime(0.55, ctx.currentTime + 7);   // slow fade in
    this.music.connect(this.out);
    const mSend = ctx.createGain(); mSend.gain.value = 0.75;
    this.music.connect(mSend).connect(this.verb);

    this.clock = ctx.createGain();
    this.clock.gain.value = 0.32;
    this.clock.connect(this.out);
    const cSend = ctx.createGain(); cSend.gain.value = 1.5;                // ticks echo more than they sound
    this.clock.connect(cSend).connect(this.verb);

    this.noise();
    this.syncClock();
    this.drone();
    this.pitch = 1; this.vol = 1;
    this.nextSec = null;
    this.chordAt = ctx.currentTime + 0.05;
    this.chordIdx = 0;
    this.noteAt = ctx.currentTime + 4;
    this.timer = setInterval(() => this.schedule(), 50);
    this.schedule();
    this.paint();
  }

  noise() {
    if (this.noiseBuf) return;
    const ctx = this.st.ctx;
    this.noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.12), ctx.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  }

  // Device clocks can be wrong; GitHub's server isn't. Its Date header (1 s resolution) corrects big drifts.
  async syncClock() {
    this.skew = 0;
    try {
      const t0 = Date.now();
      const r = await fetch(new URL('../vault/meta.json', import.meta.url), { method: 'HEAD', cache: 'no-store' });
      const t1 = Date.now();
      const server = Date.parse(r.headers.get('date'));
      if (!isNaN(server)) {
        const skew = server + 500 - (t0 + t1) / 2;
        if (Math.abs(skew) > 1500) { this.skew = skew; this.nextSec = null; }
      }
    } catch { /* offline: trust the device */ }
  }

  wall() { return Date.now() + (this.skew || 0); }

  // A shared echoing bus for one-off sounds (unlock, wrong password), independent of the night music.
  fx() {
    this.st.prime();
    const ctx = this.st.ctx;
    if (!ctx) return null;
    if (!this.ctx) this.ctx = ctx;
    if (!this.fxBus) {
      this.fxBus = ctx.createGain();
      this.fxBus.gain.value = 0.9;
      this.fxBus.connect(this.st.master);
      const verb = ctx.createConvolver();
      verb.buffer = this.hall || (this.hall = this.impulse(3.5));
      const send = ctx.createGain(); send.gain.value = 0.9;
      this.fxBus.connect(send).connect(verb).connect(this.st.master);
    }
    this.noise();
    return ctx;
  }

  // Wrong password: a soft, discordant piano cluster, gently struck, ringing into the hall.
  wrong() {
    const ctx = this.fx();
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;
    const chord = WRONG_CHORDS[(this.wrongIdx = ((this.wrongIdx || 0) + 1)) % WRONG_CHORDS.length];
    chord.forEach((m, i) => this.piano(t + i * rand(0.008, 0.03), m, 0.05 + (m < 48 ? 0.015 : 0)));
  }

  piano(t, m, vel) {
    const ctx = this.ctx, f0 = midi(m) * Math.pow(2, rand(-6, 6) / 1200);
    const g = ctx.createGain();
    g.gain.value = vel;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
    g.connect(lp).connect(this.fxBus);
    for (let n = 1; n <= 7; n++) {
      const o = ctx.createOscillator();
      o.frequency.value = f0 * n * Math.sqrt(1 + 0.0004 * n * n);   // slight string inharmonicity
      const og = ctx.createGain();
      const a = 1 / Math.pow(n, 1.25), dec = 3.2 / (1 + n * 0.45);
      og.gain.setValueAtTime(0, t);
      og.gain.linearRampToValueAtTime(a, t + 0.004);
      og.gain.exponentialRampToValueAtTime(a * 0.35, t + 0.25);
      og.gain.exponentialRampToValueAtTime(0.0001, t + dec);
      o.connect(og).connect(g);
      o.start(t); o.stop(t + dec + 0.05);
    }
    const hammer = ctx.createBufferSource(); hammer.buffer = this.noiseBuf;
    const hf = ctx.createBiquadFilter(); hf.type = 'bandpass'; hf.frequency.value = 1100; hf.Q.value = 1.2;
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0, t); hg.gain.linearRampToValueAtTime(0.06, t + 0.002);
    hg.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    hammer.connect(hf).connect(hg).connect(g);
    hammer.start(t); hammer.stop(t + 0.06);
  }

  impulse(secs) {
    const ctx = this.ctx, len = Math.ceil(ctx.sampleRate * secs);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        lp += 0.25 * ((Math.random() * 2 - 1) - lp);                      // darker tail
        d[i] = lp * Math.pow(1 - t, 2.6) * (i < 400 ? i / 400 : 1);
      }
    }
    return buf;
  }

  // music voices are tracked separately so the black hole can silence them without touching the clock
  track(node, end, music = false) {
    this.voices.add(node);
    if (music) this.musicVoices.add(node);
    node.onended = () => { this.voices.delete(node); this.musicVoices.delete(node); };
    node.start(node._t || 0);
    node.stop(end);
  }

  // ── scheduler (runs every 50 ms, plans ~¼ s ahead) ──
  schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime, ahead = now + 0.25;
    const offset = this.wall() / 1000 - now;          // real time ↔ audio clock

    if (!this.dilating) {
      if (this.nextSec === null || this.nextSec - offset < now - 0.05) this.nextSec = Math.ceil(now + offset + 0.03);
      while (this.nextSec - offset < ahead) {
        const t = this.nextSec - offset;
        const ms = Math.round(this.nextSec * 1000), d = new Date(ms);
        if (d.getUTCSeconds() === 0) {
          this.tick(t, 'minute');
          if (d.getUTCMinutes() === 0) this.chime(t + 1.6, centralHour(ms) % 12 || 12);
        } else this.tick(t, d.getUTCSeconds() % 2 ? 'tock' : 'tick');
        this.nextSec += 1;
      }
    } else {
      while (this.dt < ahead && !this.silent) {
        const f = Math.pow(Math.max(0, 1 - this.k / 0.95), 1.3); // time dilation: 1 → 0 as the hole arrives
        if (f < 0.12) { this.silent = true; break; }
        this.pitch = 0.45 + 0.55 * f;
        this.vol = Math.pow(f, 0.8);
        this.tick(this.dt, this.tt++ % 2 ? 'tock' : 'tick');
        this.dt += 1 / f;
      }
    }

    if (!this.musicOff) {
      while (this.chordAt < ahead + 0.5) {
        this.pad(this.chordAt, CHORDS[this.chordIdx++ % CHORDS.length], CHORD_EVERY + 4);
        this.chordAt += CHORD_EVERY;
      }
      while (this.noteAt < ahead) {
        this.bell(this.noteAt);
        if (Math.random() < 0.3) this.bell(this.noteAt + rand(0.25, 0.6));
        this.noteAt += rand(2.5, 7);
      }
    }
  }

  // ── music ──
  drone() {
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 0.025;
    lfo.connect(lg).connect(g.gain);
    g.connect(this.music);
    for (const [m, a] of [[26, 1], [38, 0.5]]) {
      const o = ctx.createOscillator(); o.frequency.value = midi(m);
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og).connect(g);
      o._t = t; this.track(o, t + 36000, true);
    }
    lfo._t = t; this.track(lfo, t + 36000, true);
  }

  pad(t, notes, dur) {
    const ctx = this.ctx;
    const amp = 0.055 / Math.sqrt(notes.length);
    for (const m of notes) {
      for (const det of [-5, 5]) {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = midi(m);
        o.detune.value = det + rand(-2, 2);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(420, t);
        lp.frequency.linearRampToValueAtTime(rand(900, 1300), t + dur * 0.5);
        lp.frequency.linearRampToValueAtTime(380, t + dur);
        const g = ctx.createGain();
        const a = amp * (m < 45 ? 1.3 : 1);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(a, t + 4.5);
        g.gain.setValueAtTime(a, t + dur - 6);
        g.gain.linearRampToValueAtTime(0, t + dur);
        let node = o.connect(lp).connect(g);
        if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = rand(-0.5, 0.5); node = node.connect(p); }
        node.connect(this.music);
        o._t = t; this.track(o, t + dur + 0.1, true);
      }
    }
    this.stats.chords++;
  }

  bell(t) {
    const ctx = this.ctx;
    const f = midi(BELL_NOTES[(Math.random() * BELL_NOTES.length) | 0]);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 4);
    let node = g;
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = rand(-0.8, 0.8); g.connect(p); node = p; }
    node.connect(this.music);
    for (const [r, a] of [[1, 1], [2.76, 0.18], [5.4, 0.06]]) {
      const o = ctx.createOscillator(); o.frequency.value = f * r;
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og).connect(g);
      o._t = t; this.track(o, t + 4.1, true);
    }
    this.stats.notes++;
  }

  // ── the clock ──
  tick(t, kind) {
    const ctx = this.ctx, p = this.pitch, v = this.vol;
    const spec = {
      tick: { bp: 2700, lvl: 0.5, dec: 0.045, body: 185, bl: 0.22, bd: 0.07 },
      tock: { bp: 2250, lvl: 0.46, dec: 0.05, body: 160, bl: 0.24, bd: 0.08 },
      minute: { bp: 1500, lvl: 0.85, dec: 0.11, body: 104, bl: 0.5, bd: 0.2 },
    }[kind];
    const click = (at, bp, lvl, dec) => {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      n.playbackRate.value = p;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = bp * p; f.Q.value = 5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(lvl * v, at + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dec);
      n.connect(f).connect(g).connect(this.clock);
      n._t = at; this.track(n, at + dec + 0.02);
    };
    click(t, spec.bp, spec.lvl, spec.dec);
    const o = ctx.createOscillator(); o.frequency.value = spec.body * p;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(spec.bl * v, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + spec.bd);
    o.connect(g).connect(this.clock);
    o._t = t; this.track(o, t + spec.bd + 0.02);
    if (kind === 'minute') {                     // the heavier minute hand: a second clunk and a faint ring
      click(t + 0.038, 900, 0.55, 0.12);
      const r = ctx.createOscillator(); r.frequency.value = 1180 * p;
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0, t); rg.gain.linearRampToValueAtTime(0.03 * v, t + 0.004);
      rg.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      r.connect(rg).connect(this.clock);
      r._t = t; this.track(r, t + 0.4);
      this.stats.minutes++;
    }
    this.stats.ticks++;
  }

  chime(t, count) {
    for (let i = 0; i < count; i++) this.gong(t + i * 3.4);
  }

  gong(t) {
    const ctx = this.ctx, base = midi(50);       // D3
    const g = ctx.createGain();
    g.gain.value = 0.9;
    g.connect(this.clock);
    for (const [r, a, d] of [[0.5, 0.25, 9], [1, 0.32, 8], [2, 0.14, 5.5], [2.76, 0.12, 4.5], [4.07, 0.08, 3], [5.4, 0.05, 2.2]]) {
      const o = ctx.createOscillator();
      o.frequency.value = base * r;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0, t);
      og.gain.linearRampToValueAtTime(a, t + 0.008);
      og.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(og).connect(g);
      o._t = t; this.track(o, t + d + 0.05);
    }
    this.stats.gongs++;
  }

  // ── the right password: two soft lock clicks, then a rising D-major bell arpeggio and a warm swell
  // (the night music is D minor — the welcome resolves it to major)
  unlock() {
    const ctx = this.fx();
    if (!ctx) return;
    const t = ctx.currentTime + 0.03;
    const bus = this.fxBus;
    const click = (at, f, lvl) => {
      const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(lvl, at + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
      n.connect(bp).connect(g).connect(bus); n.start(at); n.stop(at + 0.08);
    };
    click(t, 1900, 0.18);
    click(t + 0.07, 1250, 0.24);
    const bell = (at, m, lvl) => {
      const f = midi(m);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(lvl, at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 3.2);
      g.connect(bus);
      for (const [r, a] of [[1, 1], [2.76, 0.15], [5.4, 0.05]]) {
        const o = ctx.createOscillator(); o.frequency.value = f * r;
        const og = ctx.createGain(); og.gain.value = a;
        o.connect(og).connect(g); o.start(at); o.stop(at + 3.3);
      }
    };
    [74, 78, 81, 86, 90].forEach((m, i) => bell(t + 0.28 + i * 0.11, m, 0.06 - i * 0.006));   // D F♯ A D F♯
    for (const m of [50, 57, 66]) {                                                         // soft D-major swell
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(m);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + 0.2); g.gain.linearRampToValueAtTime(0.035, t + 1.2);
      g.gain.linearRampToValueAtTime(0, t + 3.6);
      o.connect(lp).connect(g).connect(bus); o.start(t + 0.2); o.stop(t + 3.7);
    }
  }

  // ── transitions ──
  // The black hole: music stops at once; the clock slows to nothing as k (0 → 1) grows.
  // Sounds for the curious who talk to the sky through the console.
  //   solve: a lock clicks open and a bell arpeggio rises (each step a little higher up the D-major scale)
  //   nope: a muted, slightly sour pair of low bells     touch: a single glass ping
  //   scope: two soft bells when the telescope finds something     finale: a long arpeggio over a swelling chord
  astra(kind, step = 0) {
    const ctx = this.fx();
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.03, bus = this.fxBus;
    const click = (at, f, lvl) => {
      const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(lvl, at + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
      n.connect(bp).connect(g).connect(bus); n.start(at); n.stop(at + 0.08);
    };
    const bell = (at, m, lvl, dur = 3.2) => {
      const f = midi(m), g = ctx.createGain();
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(lvl, at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      let node = g;
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = rand(-0.5, 0.5); g.connect(p); node = p; }
      node.connect(bus);
      for (const [r, a] of [[1, 1], [2.76, 0.15], [5.4, 0.05]]) {
        if (f * r > ctx.sampleRate * 0.45) continue;      // overtones above what the speakers can play: skip them
        const o = ctx.createOscillator(); o.frequency.value = f * r;
        const og = ctx.createGain(); og.gain.value = a;
        o.connect(og).connect(g); o.start(at); o.stop(at + dur + 0.1);
      }
    };
    const swell = (at, notes, peak, len) => {
      for (const m of notes) {
        const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midi(m);
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(peak, at + len * 0.3);
        g.gain.linearRampToValueAtTime(0, at + len);
        o.connect(lp).connect(g).connect(bus); o.start(at); o.stop(at + len + 0.1);
      }
    };
    const SCALE = [62, 64, 66, 67, 69, 71, 73];                       // D major
    const deg = (i) => SCALE[((i % 7) + 7) % 7] + 12 * Math.floor(i / 7);
    if (kind === 'solve') {
      click(t, 1900, 0.16);
      click(t + 0.07, 1250, 0.22);
      const base = Math.min(step, 14);
      [0, 2, 4, 7].forEach((d, i) => bell(t + 0.26 + i * 0.12, deg(base + d) + 12, 0.055 - i * 0.007));
      swell(t + 0.2, [50, 57, 62], 0.028, 3.2);
    } else if (kind === 'nope') {
      bell(t, 50, 0.04, 1.4); bell(t + 0.03, 51, 0.03, 1.2);
    } else if (kind === 'touch') {
      bell(t, 93, 0.022, 1.1);
    } else if (kind === 'scope') {
      bell(t, 69, 0.035, 2.4); bell(t + 0.2, 76, 0.03, 2.8);
    } else if (kind === 'finale') {
      click(t, 1900, 0.16); click(t + 0.07, 1250, 0.22);
      for (let i = 0; i < 15; i++) bell(t + 0.3 + i * 0.16, deg(i) + 12, 0.05 - i * 0.002, 4.5);
      swell(t + 0.2, [38, 50, 57, 62, 66], 0.03, 9);
    }
  }

  blackhole() {
    if (!this.on) return;
    const now = this.ctx.currentTime;
    this.musicOff = true;
    this.music.gain.cancelScheduledValues(now);
    this.music.gain.setValueAtTime(0, now);
    for (const v of [...this.musicVoices]) { try { v.stop(now + 0.03); } catch { /* ignore */ } }
    this.dilating = true;
    this.silent = false;
    this.k = 0;
    this.tt = 0;
    this.dt = now + 0.4;
  }

  dilate(k) { this.k = k; }

  // Fade everything out (unlocking) or cut it (after the void).
  stop(fade = 1.5) {
    this.stopped = true;
    this.events.forEach((t) => removeEventListener(t, this.kick, true));
    if (this.btn) this.btn.remove();
    if (!this.on) return;
    const ctx = this.ctx, now = ctx.currentTime;
    this.out.gain.cancelScheduledValues(now);
    this.out.gain.setValueAtTime(this.out.gain.value, now);
    this.out.gain.linearRampToValueAtTime(0, now + Math.max(0.02, fade));
    setTimeout(() => {
      clearInterval(this.timer);
      for (const v of this.voices) { try { v.stop(); } catch { /* ignore */ } }
      this.voices.clear();
      try { this.out.disconnect(); } catch { /* ignore */ }
    }, fade * 1000 + 100);
  }
}
