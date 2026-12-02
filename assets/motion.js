// One requestAnimationFrame loop drives every scroll effect.
// Each [data-scene] element gets a --p custom property (0 → 1) and CSS does the rest.
//   sticky: progress through a tall section whose child is position:sticky
//   view:   progress while the element travels through the viewport
//   end:    progress from "top enters viewport" to "bottom reaches bottom"

export class Motion {
  constructor(onFrame) {
    this.items = [];
    this.live = new Set();
    this.onFrame = onFrame;
    this.queued = false;
    this.tick = this.tick.bind(this);

    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const s = e.target._scene;
        if (e.isIntersecting) { this.live.add(s); continue; }
        this.live.delete(s);
        // Snap to the end state when leaving, so fast scrolling never strands a scene mid-way.
        const p = e.boundingClientRect.top > 0 ? 0 : 1;
        if (s.p !== p) { s.p = p; s.el.style.setProperty('--p', String(p)); if (s.onP) s.onP(p); }
      }
      this.request();
    }, { rootMargin: '60% 0px 60% 0px' });

    this.rev = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) { e.target.classList.add('in'); this.rev.unobserve(e.target); }
      }
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.01 });

    addEventListener('scroll', () => this.request(), { passive: true });
    let rt;
    addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => { this.measure(); this.request(); }, 80);
    });
  }

  add(root) {
    root.querySelectorAll('[data-scene]').forEach((el) => {
      const s = { el, mode: el.dataset.scene, p: -1, onP: null };
      el._scene = s;
      this.items.push(s);
      this.io.observe(el);
    });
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

  tick() {
    this.queued = false;
    const vh = innerHeight;
    const reads = [];
    for (const s of this.live) reads.push([s, s.el.getBoundingClientRect()]);
    for (const [s, r] of reads) {
      let p;
      if (s.mode === 'sticky') p = -r.top / Math.max(1, r.height - vh);
      else if (s.mode === 'view') p = (vh - r.top) / (vh + r.height);
      else p = (vh - r.top) / Math.max(1, r.height);
      p = p < 0 ? 0 : p > 1 ? 1 : p;
      if (Math.abs(p - s.p) > 0.0003) {
        s.p = p;
        s.el.style.setProperty('--p', p.toFixed(4));
        if (s.onP) s.onP(p);
      }
    }
    if (this.onFrame) this.onFrame(vh);
  }

  scene(el) { return el._scene; }
}
