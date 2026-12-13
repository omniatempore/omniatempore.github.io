// One requestAnimationFrame loop drives every scroll effect.
// Each [data-scene] element gets a --p custom property (0 → 1) and CSS does the rest.
//   sticky: progress through a tall section whose child is position:sticky
//   view:   progress while the element travels through the viewport
//   end:    progress from "top enters viewport" to "bottom reaches bottom"

//
// Two things keep it from feeling mechanical:
//   ease:   --p glides toward the scroll position instead of jumping to it, so wheel steps blend together
//   settle: when scrolling stops part-way through a scene's transition, the page drifts on to the
//           nearest resting point in the direction you were heading, so nothing is left half-done.
//           Every stop ends on a whole "frame": a pinned scene, a section centred on screen, or (for a
//           section taller than the screen) somewhere inside it. Never on the seam between two.

// Where each scene is "in between" (in --p). Outside these ranges a scene is at rest.
const ZONES = [
  ['.cover', [0, 1.01]],       // ends just above 1: once the names fade the screen is empty, so carry on to the next frame
  ['.ch-hero.has-cover', [0.12, 0.97]],
  ['.ch-hero', [0.55, 1.01]],  // likewise once a chapter title (with no cover photo) has gone
  ['.full', [-0.01, 0.7]],     // starts just below 0: the small card is never a resting point, it always opens out
  ['.quote', [-0.01, 0.85]],   // likewise: the quote always lights up
  ['.ending', [0, 0.965]],
];
const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End']);
const FRAME = '.cover, .ch-hero, .moment, .full, .gallery, .quote, .interlude, .ending';   // every block of the page
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const words = (el) => (el.textContent.match(/\S+/g) || []).length;
const videosIn = (el) => [...el.querySelectorAll('.m[data-kind="video"]')];
// Slideshow: how long a block is held, from what's in it (a beat for each paragraph and each photo).
const holdFor = (el) => {
  let ms = 1500;
  el.querySelectorAll('.body').forEach((p) => { ms += Math.max(2200, words(p) / 3.2 * 1000); });
  ms += el.querySelectorAll('.m[data-kind="image"]').length * 2400;
  return Math.max(4000, ms);
};
const EASE_MS = 75;      // how quickly --p catches up with the scroll position
const IDLE_MS = 140;     // quiet time before the page settles

export class Motion {
  constructor(onFrame) {
    this.items = [];
    this.snaps = [];
    this.live = new Set();
    this.onFrame = onFrame;
    this.queued = false;
    this.tick = this.tick.bind(this);
    this.playing = false;
    this.onPlay = null;     // told whenever the slideshow starts or stops
    this.runId = 0;         // changes whenever the slideshow starts or stops, so an old run knows to quit

    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const s = e.target._scene;
        if (e.isIntersecting) { this.live.add(s); continue; }
        this.live.delete(s);
        // Snap to the end state when leaving, so fast scrolling never strands a scene mid-way.
        const p = e.boundingClientRect.top > 0 ? 0 : 1;
        s.t = p;
        if (s.p !== p) { s.p = p; s.el.style.setProperty('--p', String(p)); if (s.onP) s.onP(p); }
      }
      this.request();
    }, { rootMargin: '60% 0px 60% 0px' });

    this.rev = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) { e.target.classList.add('in'); this.rev.unobserve(e.target); }
      }
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.01 });

    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.prev = 0;          // time of the last frame
    this.dir = 0;           // last direction the reader scrolled
    this.lastY = scrollY;
    this.scrolledAt = 0;
    this.relayout = false;  // the screen changed size while the slideshow was running
    this.user = false;      // the latest scrolling came from the reader (not a menu jump)
    this.touching = false;
    this.glide = null;

    const arm = () => { clearTimeout(this.idle); this.idle = setTimeout(() => this.settle(), IDLE_MS); };
    const input = () => { this.user = true; this.glide = null; this.pause(); arm(); };
    addEventListener('scroll', () => {
      const y = scrollY;
      if (!this.glide && y !== this.lastY) this.dir = y > this.lastY ? 1 : -1;
      this.lastY = y;
      this.scrolledAt = performance.now();
      this.request();
      arm();
    }, { passive: true });
    addEventListener('wheel', input, { passive: true });
    addEventListener('touchstart', () => { this.touching = true; this.glide = null; clearTimeout(this.idle); }, { passive: true });
    addEventListener('touchmove', () => { this.user = true; this.pause(); }, { passive: true });
    const lift = (e) => { this.touching = e.touches.length > 0; if (!this.touching) arm(); };
    addEventListener('touchend', lift, { passive: true });
    addEventListener('touchcancel', lift, { passive: true });
    addEventListener('keydown', (e) => {
      if (SCROLL_KEYS.has(e.key) && !e.target.closest?.('button, a, input, textarea')) input();
    });
    let rt;
    addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        this.measure(); this.request();
        // the screen changed size (full screen, a rotated phone): what was a whole frame may no longer be one
        if (this.playing) this.relayout = true;
        else if (performance.now() - this.scrolledAt > 300) { this.user = true; this.dir = this.dir || 1; this.settle(); }
      }, 80);
    });
  }

  add(root) {
    root.querySelectorAll('[data-scene]').forEach((el) => {
      const zone = (ZONES.find(([sel]) => el.matches(sel)) || [])[1] || null;
      const s = { el, mode: el.dataset.scene, p: -1, t: 0, span: 0, zone, onP: null };
      el._scene = s;
      this.items.push(s);
      this.io.observe(el);
    });
    this.snaps.push(...root.querySelectorAll(FRAME));
    root.querySelectorAll('[data-reveal], .mo-media').forEach((el) => this.rev.observe(el));
    this.measure();
    this.request();
  }

  // Galleries scroll sideways: their height = viewport + how far the track must travel.
  measure() {
    document.querySelectorAll('.gallery').forEach((g) => {
      const track = g.querySelector('.gal-track');
      const dist = Math.max(0, track.scrollWidth - document.documentElement.clientWidth);
      g.style.setProperty('--dist', dist + 'px');
    });
  }

  remeasureSoon() {
    clearTimeout(this.mt);
    this.mt = setTimeout(() => { this.measure(); this.request(); }, 150);
  }

  request() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(this.tick);
  }

  tick(now) {
    this.queued = false;
    const vh = innerHeight;
    const dt = now - this.prev > 100 ? 16 : now - this.prev;
    this.prev = now;
    const k = this.reduce.matches ? 1 : 1 - Math.exp(-dt / EASE_MS);
    let moving = false;
    const reads = [];
    for (const s of this.live) reads.push([s, s.el.getBoundingClientRect()]);
    for (const [s, r] of reads) {
      let t;
      if (s.mode === 'sticky') { s.span = Math.max(1, r.height - vh); t = -r.top / s.span; }
      else if (s.mode === 'view') { s.span = vh + r.height; t = (vh - r.top) / s.span; }
      else { s.span = Math.max(1, r.height); t = (vh - r.top) / s.span; }
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      s.t = t;
      // ease toward where the scroll position says we should be
      let p = s.p < 0 ? t : s.p + (t - s.p) * k;
      if (Math.abs(t - p) < 0.0004) p = t; else moving = true;
      if (p !== s.p) {
        s.p = p;
        s.el.style.setProperty('--p', p.toFixed(4));
        if (s.onP) s.onP(p);
      }
    }
    if (this.onFrame) this.onFrame(vh);
    if (moving) this.request();
  }

  // Where the page may come to rest. Each block allows a range of scroll positions [a, b]:
  // a section that fits on screen rests centred (a = b); a taller one anywhere it fills the screen.
  frames() {
    const vh = innerHeight, y = scrollY;
    return this.snaps.map((el) => {
      const r = el.getBoundingClientRect(), top = r.top + y, h = r.height;
      const s = el._scene, end = s && s.mode === 'end';
      const f = { el, top, h, zone: s ? s.zone : null };
      if (h <= vh * 1.02) f.a = f.b = top + h / 2 - vh / 2;
      else { f.a = top; f.b = top + h - vh; }
      // scroll position ↔ scene progress, matching tick()
      f.pAt = (at) => (end ? (at - top + vh) / h : (at - top) / Math.max(1, h - vh));
      f.yAt = (p) => (end ? top - vh + p * h : top + p * Math.max(1, h - vh));
      return f;
    }).filter((f) => f.h > 0).sort((p, q) => p.a - q.a);
  }

  // Scrolling has stopped: bring the page to rest on a whole frame, with no transition left half-done.
  settle() {
    if (this.playing || this.touching || this.glide || !this.user || !this.dir || this.reduce.matches) return;
    this.user = false;
    const y = scrollY, F = this.frames(), dir = this.dir;
    let target = null;
    let cur = F.find((f) => y >= f.a - 2 && y <= f.b + 2);
    if (!cur) {
      // on a seam between two frames: carry on to the next if you were well on your way, else fall back
      let lo = null, hi = null;
      for (const f of F) {
        if (f.b < y && (!lo || f.b > lo.b)) lo = f;
        if (f.a > y && (!hi || f.a < hi.a)) hi = f;
      }
      if (!lo && !hi) return;
      const t = lo && hi ? (y - lo.b) / (hi.a - lo.b) : hi ? 1 : 0;
      const on = dir > 0 ? t > 0.3 : t >= 0.7;
      cur = on ? hi : lo;
      target = on ? hi.a : lo.b;
    }
    // inside a scene's transition: carry it through in the direction of travel. That can lead off the end of
    // the frame and onto its neighbour, which may have a transition of its own, so follow the chain.
    for (let hop = 0; hop < 4 && cur.zone; hop++) {
      const p = cur.pAt(target ?? y), z = cur.zone;
      if (p <= z[0] + 0.004 || p >= z[1] - 0.004) break;
      target = cur.yAt(dir < 0 ? z[0] : z[1]);
      let next = null;
      if (target < cur.a - 2) next = F.filter((f) => f.b < cur.a).sort((m, n) => n.b - m.b)[0];        // the frame before
      else if (target > cur.b + 2) next = F.filter((f) => f.a > cur.b).sort((m, n) => m.a - n.a)[0];   // the frame after
      else break;
      if (!next) { target = Math.min(cur.b, Math.max(cur.a, target)); break; }
      target = dir < 0 ? next.b : next.a;
      cur = next;
    }
    if (target !== null) this.glideTo(target);
  }

  // Scroll smoothly to y. Resolves true on arrival, false if the reader (or a timeline jump) took over.
  glideTo(y, ms, gentle) {
    return new Promise((done) => {
      const from = scrollY;
      const max = document.documentElement.scrollHeight - innerHeight;
      const dist = Math.min(max, Math.max(0, y)) - from;
      if (Math.abs(dist) < 2) return done(true);
      const dur = ms || Math.min(3000, Math.max(450, Math.abs(dist) / innerHeight * 900));
      const g = this.glide = {};
      let t0 = 0, last = from;
      const step = (now) => {
        if (this.glide !== g) return done(false);
        if (Math.abs(scrollY - last) > 3) { this.glide = null; return done(false); }   // something else moved the page
        if (!t0) t0 = now;
        const k = Math.min(1, (now - t0) / dur);
        const e = gentle ? (1 - Math.cos(Math.PI * k)) / 2 : k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        last = from + dist * e;
        scrollTo(0, last);
        last = scrollY;
        if (k < 1) requestAnimationFrame(step); else { this.glide = null; done(true); }
      };
      requestAnimationFrame(step);
    });
  }

  // ── slideshow: moves frame to frame by itself, holding each one long enough to take it in
  toggle() { if (this.playing) this.pause(); else this.play(); }

  play() {
    if (this.playing) return;
    if (scrollY >= document.documentElement.scrollHeight - innerHeight - 2) scrollTo(0, 0);   // at the end: start over
    this.playing = true;
    this.glide = null;
    clearTimeout(this.idle);
    try {   // keep the screen awake while it plays
      navigator.wakeLock?.request('screen').then((l) => { if (this.playing) this.wake = l; else l.release(); }).catch(() => {});
    } catch { /* ignore */ }
    if (this.onPlay) this.onPlay(true);
    this.run(++this.runId).catch((err) => { console.error(err); this.pause(); });
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.runId++;
    this.glide = null;
    // paused part-way through a move: don't leave the frame half-done, carry it to its resting point
    this.user = true;
    this.dir = 1;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.settle(), IDLE_MS);
    if (this.wake) { this.wake.release().catch(() => {}); this.wake = null; }
    if (this.onPlay) this.onPlay(false);
  }

  // The slideshow's script: every place it stops, in order.
  //   y: scroll position · hold: how long to stay · ms: how long the move there takes · videos: wait for these to finish
  steps() {
    const vh = innerHeight, vw = document.documentElement.clientWidth, out = [];
    for (const f of this.frames()) {
      const el = f.el, is = (c) => el.classList.contains(c);
      if (is('cover')) out.push({ y: f.a, hold: 3500 });
      else if (is('ch-hero')) {
        if (!is('has-cover')) { out.push({ y: f.yAt(0.3), hold: 4000 }); continue; }
        out.push({ y: f.a, hold: 3500 });                                                     // the title
        out.push({ y: f.yAt(0.97), ms: 2800, hold: 4500, videos: videosIn(el) });             // the cover photo, full screen
      } else if (is('full')) out.push({ y: f.yAt(0.7), ms: 2800, hold: holdFor(el), videos: videosIn(el) });
      else if (is('quote')) {
        out.push({ y: f.a, hold: 800 });
        out.push({ y: f.yAt(0.85), ms: Math.max(2500, words(el) * 320), gentle: true, hold: 3000 });   // words light up at reading pace
      } else if (is('gallery')) {
        // one stop for the heading and the photos already in view, then one for each photo as it reaches the centre
        const track = el.querySelector('.gal-track'), tr = track.getBoundingClientRect(), dist = Math.max(1, f.h - vh);
        const first = { y: f.a, hold: holdFor(el.querySelector('.gal-head')), videos: [] };
        out.push(first);
        let lastP = 0, lastStep = first;
        for (const fig of track.children) {
          const r = fig.getBoundingClientRect();
          const p = Math.min(1, Math.max(0, (r.left - tr.left + r.width / 2 - vw / 2) / dist));
          const m = fig.querySelector('.m'), video = m && m.dataset.kind === 'video';
          if ((p - lastP) * dist < vw * 0.12) {         // barely any further along: shares the stop
            if (lastStep !== first) lastStep.hold += 1500;
            if (video) lastStep.videos.push(m);
            continue;
          }
          lastStep = { y: f.yAt(p), ms: 1400, hold: video ? 1200 : 2800, videos: video ? [m] : [] };
          out.push(lastStep);
          lastP = p;
        }
      } else if (is('ending')) out.push({ y: f.yAt(0.965), ms: 9000, gentle: true, hold: 5000 });
      else if (f.a === f.b) out.push({ y: f.a, hold: holdFor(el), videos: videosIn(el) });   // a moment or interlude that fits the screen
      else {
        // taller than the screen: read down it a screenful at a time
        const n = Math.max(1, Math.ceil((f.b - f.a) / (vh * 0.75))), hold = Math.max(3000, holdFor(el) / (n + 1));
        for (let k = 0; k <= n; k++) out.push({ y: f.a + (f.b - f.a) * k / n, hold, videos: k ? [] : videosIn(el) });
      }
    }
    return out.sort((p, q) => p.y - q.y);
  }

  async run(id) {
    const live = () => this.playing && this.runId === id;
    let here = true;   // the first stop may be the frame we're already on
    while (live()) {
      // the script is rebuilt before every move: photos arriving can change how long the page is
      const y = scrollY;
      const steps = this.steps();
      const s = here === 'near' ? steps.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a), steps[0])
        : steps.find((t) => (here ? t.y >= y - 2 : t.y > y + 2));
      if (!s) break;
      here = false;
      const dist = Math.abs(s.y - y);
      const ms = dist < 2 ? 0 : s.ms || Math.min(2600, Math.max(900, dist / innerHeight * 1100));
      const arrived = await this.glideTo(s.y, ms, s.gentle);
      if (!live()) return;
      const stayed = arrived && !this.relayout && await this.rest(s, live);
      if (!live()) return;
      if (!stayed) {   // a jump from the timeline: wait for it to land, then carry on from there
        let last = scrollY, still = 0;
        while (live() && still < 500) { await sleep(100); if (scrollY === last) still += 100; else { still = 0; last = scrollY; } }
        here = this.relayout ? 'near' : true;   // after a resize, line the nearest stop back up
        this.relayout = false;
      }
    }
    if (live()) this.pause();
  }

  // Hold a stop: for its time, and until any videos on it have played through. False if the page moved under us.
  async rest(s, live) {
    const t0 = performance.now(), at = scrollY;
    const vids = (s.videos || []).map((m) => ({ m, began: 0, last: 0, done: false }));
    for (;;) {
      await sleep(150);
      if (!live()) return false;
      if (Math.abs(scrollY - at) > 4 || this.relayout) return false;
      const now = performance.now();
      for (const w of vids) {
        if (w.done) continue;
        const v = w.m._video;
        if (!v) { w.done = w.m.classList.contains('failed') || now - t0 > 10000; continue; }   // still loading: give it a while
        if (!w.began) {   // play it from the top
          w.began = now;
          try { v.currentTime = 0; } catch { /* ignore */ }
          v.play().catch(() => {});
          continue;
        }
        const len = isFinite(v.duration) && v.duration > 0 ? v.duration : 0, t = v.currentTime;
        w.done = v.ended || t < w.last - 0.5 || (len && t >= len - 0.3)      // finished, or looped back round
          || now - w.began > (len ? len * 1000 + 5000 : 60000);              // stalled: don't wait forever
        w.last = t;
      }
      if (now - t0 >= s.hold && vids.every((w) => w.done)) return true;
    }
  }

  scene(el) { return el._scene; }
}
