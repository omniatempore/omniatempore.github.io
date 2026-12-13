// Timeline rail (desktop) + timeline sheet (phones). Both jump to any chapter or moment.

function h(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

// Play / pause: two halves that reshape from a triangle into two bars.
function playButton(cls, onPlay) {
  const b = h('button', cls);
  b.type = 'button';
  const pp = h('span', 'pp');
  const ico = h('span', 'pp-ico');
  ico.append(h('i'), h('i'));
  pp.append(ico);
  b.append(pp);
  b.addEventListener('click', onPlay);
  return b;
}

export class Nav {
  constructor(entries, { onLock, onPlay } = {}) {
    this.entries = entries;
    this.active = -2;   // nothing painted yet (-1 means: on the cover, before the first entry)

    // ── desktop rail
    const rail = this.rail = h('nav', 'rail');
    rail.setAttribute('aria-label', 'Timeline');
    const track = h('div', 'rail-track');
    this.fill = h('div', 'rail-fill');
    track.append(this.fill);
    const list = h('ol', 'rail-list');
    this.items = entries.map((e, i) => {
      const li = h('li', e.level ? 'rail-mo' : 'rail-ch');
      const a = h('a');
      a.href = '#' + e.el.id;
      a.append(h('span', 'dot'));
      if (!e.level) a.append(h('span', e.year === '∞' ? 'yr inf' : 'yr', e.year || ''));
      const txt = h('span', 'txt');
      txt.append(h('span', 'lbl', e.label));
      if (e.sub) txt.append(h('span', 'sub', e.sub));
      a.append(txt);
      a.addEventListener('click', (ev) => { ev.preventDefault(); this.go(i); });
      li.append(a);
      list.append(li);
      return li;
    });
    this.plays = [];
    if (onPlay) {
      const play = playButton('rail-play', onPlay);
      this.playLbl = h('span', 'pp-lbl', 'Play');
      play.append(this.playLbl);
      rail.classList.add('has-play');
      rail.append(play);
      this.plays.push(play);
    }
    rail.append(track, list);
    // The rail opens while the mouse is over it and stays a moment after the mouse leaves, so brushing past
    // its edge doesn't snap it shut. Starting the slideshow closes it straight away.
    const GRACE = 700;
    rail.addEventListener('mouseenter', () => { clearTimeout(this.shut); rail.classList.add('open'); });
    rail.addEventListener('mouseleave', () => {
      clearTimeout(this.shut);
      this.shut = setTimeout(() => rail.classList.remove('open'), GRACE);
    });

    // ── phone chip + sheet
    const chip = this.chip = h('button', 'chip');
    chip.type = 'button';
    chip.setAttribute('aria-label', 'Open timeline');
    this.chipLbl = h('span', 'chip-lbl', '');
    chip.append(h('span', 'chip-dot'), this.chipLbl);
    const sheet = this.sheet = h('div', 'sheet');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Timeline');
    const panel = h('div', 'sheet-panel');
    const top = h('div', 'sheet-top');
    top.append(h('p', 'sheet-title', 'Our timeline'));
    if (onPlay) {
      const play = playButton('sheet-play', () => { this.close(); onPlay(); });
      top.append(play);
      this.plays.push(play);
    }
    panel.append(top);
    const sl = h('ol', 'sheet-list');
    this.sheetItems = entries.map((e, i) => {
      const li = h('li', e.level ? 'sh-mo' : 'sh-ch');
      const a = h('a');
      a.href = '#' + e.el.id;
      a.append(h('span', 'lbl', e.label));
      if (e.sub) a.append(h('span', 'sub', e.sub));
      a.addEventListener('click', (ev) => { ev.preventDefault(); this.close(); this.go(i); });
      li.append(a);
      sl.append(li);
      return li;
    });
    panel.append(sl);
    if (onLock) {
      const lock = h('button', 'sheet-lock', 'Lock');
      lock.type = 'button';
      lock.addEventListener('click', onLock);
      panel.append(lock);
    }
    sheet.append(panel);
    chip.addEventListener('click', () => this.open());
    sheet.addEventListener('click', (e) => { if (e.target === sheet) this.close(); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });

    document.body.append(rail, chip, sheet);
    this.setPlaying(false);
  }

  setPlaying(on) {
    if (on) {   // get out of the way: close the rail now, even with the mouse still on the button
      clearTimeout(this.shut);
      this.rail.classList.remove('open');
      if (this.rail.contains(document.activeElement)) document.activeElement.blur();
    }
    for (const b of this.plays) {
      b.classList.toggle('playing', on);
      b.setAttribute('aria-label', on ? 'Pause slideshow' : 'Play slideshow');
      b.title = on ? 'Pause' : 'Play';
    }
    if (this.playLbl) this.playLbl.textContent = on ? 'Pause' : 'Play';
  }

  open() { this.sheet.classList.add('open'); this.sheetItems[Math.max(0, this.active)]?.scrollIntoView({ block: 'center' }); }
  close() { this.sheet.classList.remove('open'); }

  target(i) {
    const e = this.entries[i];
    const r = e.el.getBoundingClientRect();
    const top = r.top + scrollY;
    // a section that fits on screen lands centred (a whole frame); anything taller lands at its top
    if (e.land === 'top') return top + Math.min(0, (r.height - innerHeight) / 2);
    return top + Math.max(0, r.height - innerHeight) * e.land;
  }

  go(i) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    scrollTo({ top: this.target(i), behavior: reduce ? 'auto' : 'smooth' });
    history.replaceState(null, '', '#' + this.entries[i].el.id);
  }

  // Cache positions (on load / resize) so per-frame updates never force a layout.
  measure() {
    this.tops = this.entries.map((_, k) => this.target(k));
    this.dots = this.items.map((li) => li.offsetTop + li.offsetHeight / 2);
  }

  // Called every frame by the scroll tracker.
  update(vh) {
    if (!this.tops) this.measure();
    const probe = scrollY + vh * 0.4;
    const tops = this.tops;
    let i = 0;
    for (let k = 0; k < tops.length; k++) if (tops[k] <= probe + 1) i = k;
    // fraction toward the next entry → smooth progress line
    let f = 0;
    if (i < tops.length - 1) f = Math.min(1, Math.max(0, (probe - tops[i]) / Math.max(1, tops[i + 1] - tops[i])));
    const d = this.dots;
    const y = d[i] + ((d[i + 1] ?? d[i]) - d[i]) * f;
    this.fill.style.setProperty('--fill', Math.max(0, y - d[0]).toFixed(1) + 'px');

    const on = tops[0] > probe + 1 ? -1 : i;   // the cover has no entry of its own: nothing is lit while it's showing
    if (on !== this.active) {
      this.items[this.active]?.classList.remove('on');
      this.sheetItems[this.active]?.classList.remove('on');
      this.active = on;
      this.items[on]?.classList.add('on');
      this.sheetItems[on]?.classList.add('on');
      // open the chapter that contains the active entry
      let ch = i; while (ch > 0 && this.entries[ch].level) ch--;
      this.items.forEach((li, k) => {
        let c = k; while (c > 0 && this.entries[c].level) c--;
        li.classList.toggle('open', c === ch);
      });
      const e = this.entries[on];
      this.chipLbl.textContent = !e ? 'Timeline' : e.sub ? `${e.label} · ${e.sub}` : e.label;
    }
  }
}
