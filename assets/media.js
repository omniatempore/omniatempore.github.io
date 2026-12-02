// Streams media in the order you're about to need it.
// Sections are watched with a generous margin (~2 screens ahead); when one gets close, all of
// its photos/videos are queued, fetched + decrypted in the worker, decoded off-screen, then faded in.

export class Media {
  constructor(vault, { onReady, onSound } = {}) {
    this.vault = vault;
    this.onReady = onReady;
    this.onSound = onSound;
    this.queue = [];
    this.active = 0;
    this.max = 4;

    this.near = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        this.near.unobserve(e.target);
        e.target.querySelectorAll('.m[data-src]').forEach((m) => this.enqueue(m));
      }
    }, { rootMargin: '200% 0px 200% 0px' });

    this.vis = new IntersectionObserver((entries) => {
      for (const e of entries) this.visible(e.target, e.isIntersecting);
    }, { threshold: 0.15 });
  }

  watch(groups) { groups.forEach((g) => this.near.observe(g)); }

  // Load these first (e.g. what's on screen right after unlocking).
  preload(els) {
    return Promise.all(els.map((m) => new Promise((res) => {
      if (m.classList.contains('ready') || m.classList.contains('failed')) return res();
      (m._wait ||= []).push(res);
      this.enqueue(m, true);
    })));
  }

  enqueue(m, urgent) {
    if (m._queued) {
      if (urgent) { const i = this.queue.indexOf(m); if (i > 0) { this.queue.splice(i, 1); this.queue.unshift(m); } }
      return;
    }
    m._queued = true;
    urgent ? this.queue.unshift(m) : this.queue.push(m);
    this.pump();
  }

  pump() {
    while (this.active < this.max && this.queue.length) {
      const m = this.queue.shift();
      this.active++;
      this.load(m).finally(() => { this.active--; this.pump(); });
    }
  }

  async load(m) {
    const path = m.dataset.src;
    try {
      if (!path) throw Object.assign(new Error('No file set'), { code: 'missing' });
      const url = await this.vault.url(path);
      if (m.dataset.kind === 'video') await this.video(m, url);
      else {
        const img = new Image();
        img.alt = m.dataset.alt || '';
        img.decoding = 'async';
        img.src = url;
        try { await img.decode(); } catch { /* still show it */ }
        m.append(img);
      }
      requestAnimationFrame(() => m.classList.add('ready'));
    } catch (e) {
      m.classList.add('failed');
      m.dataset.msg = e.code === 'missing' ? 'Missing file: ' + path : 'Could not load ' + path;
    }
    if (this.onReady) this.onReady(m);
    (m._wait || []).forEach((r) => r());
    m._wait = null;
  }

  async video(m, url) {
    const v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    if (m.dataset.poster) { try { v.poster = await this.vault.url(m.dataset.poster); } catch { /* optional */ } }
    v.src = url;
    await new Promise((res) => {
      v.addEventListener('loadeddata', res, { once: true });
      v.addEventListener('error', res, { once: true });
      setTimeout(res, 6000);
    });
    m.append(v);
    if (m.dataset.sound) {
      const b = document.createElement('button');
      b.className = 'snd';
      b.type = 'button';
      b.setAttribute('aria-label', 'Play this video with sound');
      b.addEventListener('click', () => {
        v.muted = !v.muted;
        b.classList.toggle('on', !v.muted);
        if (!v.muted) v.play().catch(() => {});
        if (this.onSound) this.onSound(!v.muted);
      });
      m.append(b);
      m._snd = b;
    }
    m._video = v;
    this.vis.observe(m);
  }

  visible(m, on) {
    const v = m._video;
    if (!v) return;
    if (on) v.play().catch(() => {});
    else {
      v.pause();
      if (!v.muted) { v.muted = true; m._snd && m._snd.classList.remove('on'); this.onSound && this.onSound(false); }
    }
  }
}
