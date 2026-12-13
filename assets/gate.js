// Wrong-password theatre.
//  • Counts wrong attempts for this browser session (sessionStorage → a new tab/window starts fresh).
//  • Each attempt gets the next message from messages.js, hand-written in glowing red ink in real time,
//    which then lifts off and dissolves into embers that cool into stars.
//  • After the last message, one more wrong attempt: "You were warned..." and the black hole.

import { MESSAGES, FINAL } from './messages.js';

const TRIES = 'os.tries';
const VOID = 'os.void';
const FONT = '"Scribe", "Snell Roundhand", "Segoe Script", cursive';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const rand = (a, b) => a + Math.random() * (b - a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { sessionStorage.removeItem(k); } catch { /* ignore */ } },
};

class Scribe {
  constructor(host, sky, field) {
    this.host = host;
    this.sky = sky;
    this.field = field;
    this.cur = null;
    this.measure = document.createElement('canvas').getContext('2d');
  }

  fontReady() {
    if (!this.ready) {
      this.ready = Promise.race([
        document.fonts ? document.fonts.load(`32px ${FONT}`) : Promise.resolve(),
        sleep(1500),
      ]).catch(() => {});
    }
    return this.ready;
  }

  // Break text into lines that fit, using the real font metrics.
  layout(text, fs, maxW) {
    const m = this.measure;
    m.font = `500 ${fs}px ${FONT}`;
    const lines = [];
    let line = '';
    for (const w of text.split(' ')) {
      const t = line ? line + ' ' + w : w;
      if (line && m.measureText(t).width > maxW) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    return lines.map((s) => {
      const xs = [0];
      for (let i = 1; i <= s.length; i++) xs.push(m.measureText(s.slice(0, i)).width);
      return { s, xs };
    });
  }

  async write(text, { keep = false, big = false, white = false, gold = false, pace = 1 } = {}) {
    if (this.cur) this.cur.dissolve(true);
    await this.fontReady();

    const fs = Math.round(Math.min(big ? 40 : 23, Math.max(big ? 30 : 17, innerWidth * (big ? 0.075 : 0.043))));
    const pad = fs * 0.5;
    const maxW = Math.min(640, innerWidth * 0.92) - pad * 2;
    const lines = this.layout(text, fs, maxW);

    const el = document.createElement('div');
    el.className = 'scribe' + (big ? ' big' : '') + (white ? ' white' : '') + (gold ? ' gold' : '');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-label', text);
    el.style.setProperty('--fs', fs + 'px');
    const nib = document.createElement('i');
    nib.className = 'nib';
    const rows = lines.map((ln) => {
      const row = document.createElement('div');
      row.className = 'row';
      const ink = document.createElement('span');
      ink.className = 'ink';
      ink.textContent = ln.s;
      ink.setAttribute('aria-hidden', 'true');
      ink.style.setProperty('--x', '0px');
      row.append(ink);
      el.append(row);
      return { ...ln, ink };
    });
    el.append(nib);
    this.host.append(el);
    if (!white && !gold) this.field.classList.add('angry');

    // Timeline: a little time per letter, longer for spaces & punctuation, a pen-lift between lines.
    const steps = [];
    let t = 120;
    rows.forEach((r, li) => {
      if (li) t += 170;
      for (let i = 0; i < r.s.length; i++) {
        const ch = r.s[i];
        let d = rand(44, 72);
        if (ch === ' ') d = rand(70, 110);
        else if (/[.,!?…)]/.test(ch)) d = rand(150, 240);
        d *= pace;
        if (reduced) d = 4;
        steps.push({ li, i, t0: t, t1: t + d });
        t += d;
      }
    });
    const total = t;

    const job = { el, done: false, gone: false };
    job.dissolve = (fast) => this.dissolve(job, fast);
    this.cur = job;

    const start = performance.now();
    let lastSpark = 0;
    await new Promise((resolve) => {
      const frame = (now) => {
        if (job.gone) return resolve();
        const e = now - start;
        let k = 0;
        while (k < steps.length - 1 && steps[k].t1 <= e) k++;
        const s = steps[k];
        rows.forEach((r, li) => {
          if (li < s.li) r.ink.style.setProperty('--x', '99999px');
          else if (li > s.li) r.ink.style.setProperty('--x', '0px');
        });
        const r = rows[s.li];
        const f = Math.min(1, Math.max(0, (e - s.t0) / (s.t1 - s.t0)));
        const x = r.xs[s.i] + (r.xs[s.i + 1] - r.xs[s.i]) * f;
        r.ink.style.setProperty('--x', (x + pad) + 'px');
        const nx = r.ink.offsetLeft + pad + x;
        const ny = r.ink.offsetTop + fs * (0.62 + 0.12 * Math.sin(e / 55));
        nib.style.transform = `translate(${nx.toFixed(1)}px, ${ny.toFixed(1)}px)`;
        nib.classList.add('on');
        if (now - lastSpark > 45 && !reduced) { lastSpark = now; this.spark(el, nx, ny); }
        if (e >= total) {
          rows.forEach((row) => row.ink.style.setProperty('--x', '99999px'));
          nib.classList.remove('on');
          job.done = true;
          return resolve();
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });

    if (job.gone || keep) return job;
    await sleep(2600 + text.length * 22);
    if (!job.gone) this.dissolve(job, false);
    return job;
  }

  spark(el, x, y) {
    const s = document.createElement('b');
    s.className = 'spark';
    s.style.setProperty('--sx', `${x}px`);
    s.style.setProperty('--sy', `${y}px`);
    s.style.setProperty('--dx', `${rand(-14, 14).toFixed(1)}px`);
    s.style.setProperty('--dy', `${rand(6, 26).toFixed(1)}px`);
    s.addEventListener('animationend', () => s.remove(), { once: true });
    el.append(s);
  }

  // Lift the words off the page; their light rises into the sky as embers that cool into stars.
  dissolve(job, fast) {
    if (job.gone) return;
    job.gone = true;
    if (this.cur === job) { this.cur = null; this.field.classList.remove('angry', 'wrong'); }
    const rects = [...job.el.querySelectorAll('.ink')].map((n) => n.getBoundingClientRect());
    if (this.sky && this.sky.embers) this.sky.embers(rects, fast ? 0.4 : 1);
    job.el.classList.add(fast ? 'gone-fast' : 'gone');
    setTimeout(() => job.el.remove(), fast ? 700 : 2400);
  }
}

export class Gate {
  constructor({ lock, form, field, input, sky, soundtrack, lockAudio }) {
    Object.assign(this, { lock, form, field, input, sky, soundtrack, lockAudio });
    this.tries = parseInt(store.get(TRIES) || '0', 10) || 0;
    this.scribe = new Scribe(form, sky, field);
    // fetch the handwriting font quietly once the lock screen is up
    const load = () => this.scribe.fontReady();
    if ('requestIdleCallback' in window) window.requestIdleCallback(load, { timeout: 3000 });
    else setTimeout(load, 1200);
  }

  get consumed() { return store.get(VOID) === '1'; }

  // Called for every wrong password. Resolves true if the session has just been swallowed.
  async wrong() {
    this.tries = (parseInt(store.get(TRIES) || '0', 10) || 0) + 1;
    store.set(TRIES, String(this.tries));
    if (this.tries > MESSAGES.length) { await this.end(); return true; }
    this.scribe.write(MESSAGES[this.tries - 1]);
    return false;
  }

  // test: plays the whole finale without counting it or locking the session (reload brings the sky back).
  async end({ test = false } = {}) {
    this.input.disabled = true;
    this.input.blur();
    if (!test) store.del('os.k');
    this.field.classList.add('sucked');
    const job = await this.scribe.write(FINAL, { keep: true, big: true });
    await sleep(2600);
    if (!test) store.set(VOID, '1');
    const { consume } = await import('./blackhole.js');
    await consume({
      lock: this.lock,
      sky: this.sky,
      audio: this.soundtrack,
      onStart: () => { job.el.classList.add('swallow'); if (this.lockAudio) this.lockAudio.blackhole(); },
      onProgress: (k) => { if (this.lockAudio) this.lockAudio.dilate(k); },
    });
    if (this.lockAudio) this.lockAudio.stop(0.5);
    this.showVoid();
  }

  // The right password: the field fades, "Welcome" is written in white, and it stays until the lock screen fades it.
  async welcome() {
    if (this.scribe.cur) this.scribe.cur.dissolve(true);
    this.input.disabled = true;
    this.input.blur();
    this.field.classList.remove('angry', 'wrong');
    this.field.classList.add('accepted');
    await sleep(350);
    await this.scribe.write('Welcome', { keep: true, big: true, white: true, pace: 1.8 });
    await sleep(1400);
  }

  // Gold ink, for those who answer the sky through the console.
  inscribe(text, opts = {}) {
    if (this.consumed || !this.lock.isConnected) return Promise.resolve();
    return this.scribe.write(text, { ...opts, gold: true });
  }

  // The night is gone for this session.
  showVoid() {
    this.lock.classList.add('void');
    this.form.remove();
  }
}
