// Timeline rail (desktop) + timeline sheet (phones). Both jump to any chapter or moment.

function h(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

export class Nav {
  constructor(entries, { onLock } = {}) {
    this.entries = entries;
    this.active = -1;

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
      if (!e.level) a.append(h('span', 'yr', e.year || ''));
      const txt = h('span', 'txt');
      txt.append(h('span', 'lbl', e.label));
      if (e.sub) txt.append(h('span', 'sub', e.sub));
      a.append(txt);
      a.addEventListener('click', (ev) => { ev.preventDefault(); this.go(i); });
      li.append(a);
      list.append(li);
      return li;
    });
    rail.append(track, list);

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
    panel.append(h('p', 'sheet-title', 'Our timeline'));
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
  }

  open() { this.sheet.classList.add('open'); this.sheetItems[Math.max(0, this.active)]?.scrollIntoView({ block: 'center' }); }
  close() { this.sheet.classList.remove('open'); }

  target(i) {
    const e = this.entries[i];
    const r = e.el.getBoundingClientRect();
    const top = r.top + scrollY;
    if (e.land === 'top') return top - (e.level ? innerHeight * 0.08 : 0);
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

    if (i !== this.active) {
      this.items[this.active]?.classList.remove('on');
      this.sheetItems[this.active]?.classList.remove('on');
      this.active = i;
      this.items[i].classList.add('on');
      this.sheetItems[i].classList.add('on');
      // open the chapter that contains the active entry
      let ch = i; while (ch > 0 && this.entries[ch].level) ch--;
      this.items.forEach((li, k) => {
        let c = k; while (c > 0 && this.entries[c].level) c--;
        li.classList.toggle('open', c === ch);
      });
      const e = this.entries[i];
      this.chipLbl.textContent = e.sub ? `${e.label} · ${e.sub}` : e.label;
    }
  }
}
