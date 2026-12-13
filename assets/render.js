// Turns story.json into DOM. All story text goes in via textContent (never innerHTML).

const VIDEO_RE = /\.(mp4|m4v|mov|webm)$/i;

function h(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null && text !== '') el.textContent = text;
  return el;
}

function paras(text) {
  if (!text) return [];
  const list = Array.isArray(text) ? text : String(text).split(/\n\s*\n/);
  return list.map((t) => String(t).trim()).filter(Boolean);
}

function aspect(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  const m = String(v).match(/^\s*([\d.]+)\s*[/:x]\s*([\d.]+)\s*$/);
  return m ? parseFloat(m[1]) / parseFloat(m[2]) : parseFloat(v) || 0;
}

export function createRenderer(vault) {
  const used = new Set();
  const slug = (s, fallback) => {
    let base = String(s || fallback || 'section').toLowerCase().normalize('NFKD')
      .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
    let id = base, i = 2;
    while (used.has(id) || document.getElementById(id)) id = `${base}-${i++}`;
    used.add(id);
    return id;
  };

  const zones = [];   // {el, theme?, audio?}
  const navs = [];    // {el, label, sub, level, land}
  const groups = [];  // elements whose media load together

  function fig(ref, cls) {
    if (typeof ref === 'string') ref = { src: ref };
    ref = ref || {};
    const f = h('figure', 'fig' + (cls ? ' ' + cls : ''));
    const m = h('div', 'm');
    const info = vault.info(ref.src);
    const kind = (info && info.kind) || (VIDEO_RE.test(ref.src || '') ? 'video' : 'image');
    const ar = aspect(ref.aspect) || (info && info.w && info.h ? info.w / info.h : kind === 'video' ? 16 / 9 : 4 / 5);
    f.style.setProperty('--ar', ar.toFixed(4));
    m.dataset.src = ref.src || '';
    m.dataset.kind = kind;
    if (ref.alt) m.dataset.alt = ref.alt;
    if (ref.poster) m.dataset.poster = ref.poster;
    if (ref.sound) m.dataset.sound = '1';
    if (ref.focus) m.style.setProperty('--focus', ref.focus);
    f.append(m);
    if (ref.caption) f.append(h('figcaption', null, ref.caption));
    return f;
  }

  function head(b, cls) {
    const wrap = h('div', cls || 'head');
    if (b.date) wrap.append(h('p', 'date', b.date));
    if (b.title) wrap.append(h('h3', 'title', b.title));
    for (const p of paras(b.text)) wrap.append(h('p', 'body', p));
    return wrap;
  }

  function register(el, b, land, fallback) {
    el.id = slug(b.id || b.nav || b.title, fallback);
    if (b.nav) navs.push({ el, label: b.nav, sub: b.date || '', level: 1, land });
    if (b.audio !== undefined) zones.push({ el, audio: b.audio || null });
  }

  // ───────── blocks ─────────
  const blocks = {
    moment(b) {
      const media = (b.media || []).slice(0, 3);
      const el = h('article', 'moment');
      el.dataset.scene = 'view';
      el.dataset.layout = b.layout || 'left';
      el.dataset.count = String(media.length);
      if (media.length) {
        const mm = h('div', 'mo-media');
        media.forEach((ref, i) => mm.append(fig(ref, 'mo-fig mo-fig-' + (i + 1))));
        mm.style.setProperty('--ar1', mm.firstChild.style.getPropertyValue('--ar'));   // the group is sized from its main photo
        const stage = h('div', 'mo-stage');   // the space the photos are given; on phones they shrink to fit it
        stage.append(mm);
        el.append(stage);
      }
      const text = head(b, 'mo-text');
      text.dataset.reveal = '';
      el.append(text);
      register(el, b, 'top', 'moment');
      groups.push(el);
      return el;
    },

    full(b) {
      const el = h('section', 'full');
      el.dataset.scene = 'sticky';
      const st = h('div', 'sticky');
      st.append(fig(b.media, 'full-fig'));
      const cap = head(b, 'full-cap');
      st.append(cap);
      el.append(st);
      register(el, b, 0.7, 'full');
      groups.push(el);
      return el;
    },

    gallery(b) {
      const el = h('section', 'gallery');
      el.dataset.scene = 'sticky';
      const st = h('div', 'sticky');
      st.append(head(b, 'gal-head'));
      const track = h('div', 'gal-track');
      (b.items || []).forEach((ref, i) => {
        const f = fig(ref, 'gal-fig');
        f.style.setProperty('--i', String(i));
        track.append(f);
      });
      st.append(track);
      el.append(st);
      register(el, b, 0, 'gallery');
      groups.push(el);
      return el;
    },

    quote(b) {
      const el = h('section', 'quote');
      el.dataset.scene = 'sticky';
      const st = h('div', 'sticky');
      const bq = h('blockquote');
      const p = h('p');
      const words = String(b.text || '').split(/\s+/).filter(Boolean);
      p.style.setProperty('--n', String(words.length));
      words.forEach((w, i) => {
        const s = h('span', 'w', w);
        s.style.setProperty('--i', String(i));
        p.append(s, ' ');
      });
      bq.append(p);
      if (b.cite) bq.append(h('cite', null, b.cite));
      st.append(bq);
      el.append(st);
      register(el, b, 0.85, 'quote');
      return el;
    },

    text(b) {
      const el = h('section', 'interlude');
      const inner = head(b, 'il-text');
      inner.dataset.reveal = '';
      el.append(inner);
      register(el, b, 'top', 'text');
      return el;
    },
  };

  // ───────── page ─────────
  function cover(c, firstTheme) {
    const el = h('section', 'cover');
    el.id = slug('start');
    el.dataset.scene = 'sticky';
    el.dataset.theme = c.theme || firstTheme || 'dawn';
    const st = h('div', 'sticky');
    const inner = h('div', 'cover-inner');
    if (c.eyebrow) inner.append(h('p', 'eyebrow', c.eyebrow));
    const names = h('h1', 'names');
    const [a, b] = c.names || [];
    names.append(h('span', 'n1', a || ''));
    if (b) { names.append(h('span', 'amp', '&')); names.append(h('span', 'n2', b)); }
    inner.append(names);
    if (c.tagline) inner.append(h('p', 'tagline', c.tagline));
    if (c.date) inner.append(h('p', 'cover-date', c.date));
    const cue = h('div', 'cue');
    const cueIn = h('div', 'cue-in');
    cueIn.append(h('span', null, 'Scroll'), h('i'));
    cue.append(cueIn);
    st.append(inner, cue);
    el.append(st);
    zones.push({ el, theme: el.dataset.theme, audio: c.audio || null });
    return el;
  }

  function chapter(ch, idx) {
    const el = h('section', 'chapter');
    el.id = slug(ch.id || ch.title, 'chapter-' + (idx + 1));
    el.dataset.theme = ch.theme || 'dawn';

    const hero = h('header', 'ch-hero' + (ch.cover ? ' has-cover' : ''));
    hero.dataset.scene = 'sticky';
    const st = h('div', 'sticky');
    const yr = ch.year || (String(ch.period || '').match(/\d{4}/) || [''])[0];
    if (yr) st.append(h('div', 'ch-year', yr));
    if (ch.cover) st.append(fig(ch.cover, 'ch-cover'));
    const t = h('div', 'ch-titles');
    t.append(h('h2', 'ch-title', ch.title || ''));
    if (ch.subtitle) t.append(h('p', 'ch-sub', ch.subtitle));
    if (ch.period) t.append(h('p', 'ch-period', ch.period));
    st.append(t);
    hero.append(st);
    el.append(hero);
    groups.push(hero);

    for (const b of ch.blocks || []) {
      const make = blocks[b.type];
      if (!make) { console.warn('Unknown block type:', b.type, b); continue; }
      el.append(make(b));
    }

    zones.push({ el, theme: el.dataset.theme, audio: ch.audio || null });
    // chapter entries must precede their children in nav order
    const navEntry = { el, label: ch.nav || ch.title, sub: ch.period || '', year: String(yr || ''), level: 0, land: 'top', chapter: el };
    return { el, navEntry };
  }

  function ending(e) {
    const el = h('section', 'ending');
    el.id = slug('to-be-continued');
    el.dataset.scene = 'end';
    el.dataset.theme = 'end';
    const st = h('div', 'sticky');
    const line = h('p', 'tbc');
    const text = e.text || 'To be continued';
    let i = 0;
    text.split(' ').forEach((word, wi) => {
      if (wi) line.append(' ');
      const w = h('span', 'tbc-word');
      for (const ch of word) {
        const s = h('span', 'l', ch);
        s.style.setProperty('--i', String(i++));
        w.append(s);
      }
      line.append(w);
    });
    const dots = h('span', 'dots');
    for (let d = 0; d < 3; d++) { const s = h('i', null, '.'); s.style.setProperty('--d', String(d)); dots.append(s); }
    line.append(dots);
    line.style.setProperty('--n', String(i));
    st.append(line);
    if (e.sub) st.append(h('p', 'tbc-sub', e.sub));
    el.append(st);
    zones.push({ el, theme: 'end', audio: e.audio || null });
    navs.push({ el, label: e.nav || 'To be continued', sub: e.date || '', year: '∞', level: 0, land: 0.96 });   // no year: the story goes on
    return el;
  }

  function render(story, root) {
    const frag = document.createDocumentFragment();
    const chapters = story.chapters || [];
    frag.append(cover(story.cover || {}, chapters[0] && chapters[0].theme));
    chapters.forEach((ch, i) => {
      const before = navs.length;
      const { el, navEntry } = chapter(ch, i);
      navs.splice(before, 0, navEntry);
      frag.append(el);
    });
    const end = ending(story.ending || {});
    frag.append(end);
    root.replaceChildren(frag);

    // Zones must be in document order so nested (block-level) audio overrides its chapter.
    zones.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    return { zones, navs, groups, ending: end };
  }

  return { render };
}
