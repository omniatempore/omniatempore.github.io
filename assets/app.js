// Boot sequence
//   1. Lock screen paints instantly (only lock.css + the sky).
//   2. While the password is typed, the encrypted story, the CSS and all scripts download in the background.
//   3. Key derivation + decryption run in a Web Worker, so the sky never stutters.
//   4. The warp animation hides the time spent rendering and decrypting the first photos.
//   5. After that, media streams in just ahead of where you scroll.

import { Vault } from './vault.js';
import { createRenderer } from './render.js';
import { Motion } from './motion.js';
import { Media } from './media.js';
import { Soundtrack } from './audio.js';
import { Nav } from './nav.js';

// Only the essentials above are required. Everything decorative (sky, night music & clock, the wrong-password
// theatre, the tab title) loads separately: if any of it fails on some device or browser, it is simply skipped
// and the password box still works.
const safe = (p) => p.catch((err) => { console.error(err); return null; });
const extras = {
  sky: safe(import('./sky.js')),
  lockaudio: safe(import('./lockaudio.js')),
  gate: safe(import('./gate.js')),
  title: safe(import('./title.js')),
};
extras.title.then((m) => { try { if (m) m.startTitle(); } catch (err) { console.error(err); } });

// For those who open the developer tools…
console.log('%c✦  OMNIA TEMPORE  ✦', 'font: 300 22px Georgia, serif; letter-spacing: .4em; color: #c9cfee; padding: 12px 0;');
console.log('%cQui quaerit, invenit.', 'font: italic 14px Georgia, serif; color: #8f96b8;');
console.log('%cYWRfYXN0cmEoKQ==', 'font: 12px ui-monospace, Menlo, monospace; color: #5c6286; letter-spacing: .15em;');

const KEY = 'os.k';
const $ = (s) => document.querySelector(s);
const lock = $('#lock'), form = $('#gate'), input = $('#pw'), hint = $('#hint'), field = $('.field');
const storyEl = $('#story');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try { history.scrollRestoration = 'manual'; } catch { /* ignore */ }
const vault = new Vault(new URL('./vault-worker.js', import.meta.url));

// Sound button exists from the start so the unlock gesture can prime audio.
const soundBtn = document.createElement('button');
soundBtn.type = 'button';
soundBtn.className = 'sound';
soundBtn.innerHTML = '<i></i><i></i><i></i><i></i>';
const soundtrack = new Soundtrack(vault, soundBtn);
const noGate = { consumed: false, wrong: async () => false, welcome: async () => {}, end: async () => {}, showVoid() {} };
let sky = null, lockAudio = null, gate = noGate;
const extrasReady = (async () => {
  const [skyM, laM, gateM] = await Promise.all([extras.sky, extras.lockaudio, extras.gate]);
  try { if (skyM) { sky = new skyM.Sky($('#sky')); sky.start(); } } catch (err) { console.error(err); sky = null; }
  try { if (laM) lockAudio = new laM.LockAudio(soundtrack, lock); } catch (err) { console.error(err); lockAudio = null; }
  try { if (gateM) gate = new gateM.Gate({ lock, form, field, input, sky, soundtrack, lockAudio }); } catch (err) { console.error(err); gate = noGate; }
  if (gate.consumed) { if (sky) sky.stop(); gate.showVoid(); if (lockAudio) lockAudio.stop(0); }
  safe(import('./astra.js')).then((m) => {
    try { if (m) m.init({ sky: () => sky, gate: () => gate, audio: () => lockAudio }); } catch (err) { console.error(err); }
  });
  if (location.hostname === 'localhost') window.__os = { lockAudio, gate, soundtrack, sky }; // test hook (local preview only)
})();

let busy = false;
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy || gate.consumed) return;
  const pw = input.value;
  if (!pw) { wrong(''); return; }
  soundtrack.prime(); // inside the user gesture → allowed to make sound later
  busy = true;
  // Typing this phrase previews the black-hole finale (not counted, not saved — reload to get the sky back).
  if (pw === 'blackhole_test') {
    input.value = '';
    try { await gate.end({ test: true }); } catch (err) { console.error(err); }
    return;
  }
  field.classList.remove('wrong');
  field.classList.add('busy');
  hint.textContent = '';
  try {
    const { story, raw } = await vault.unlock(pw);
    input.value = '';
    try { sessionStorage.setItem(KEY, raw); } catch { /* private mode */ }
    field.classList.remove('busy');
    try { if (lockAudio) lockAudio.unlock(); } catch (err) { console.error(err); }
    let welcome = Promise.resolve();
    try { welcome = gate.welcome ? gate.welcome() : welcome; } catch (err) { console.error(err); }
    await enter(story, false, welcome.catch(() => {}));
  } catch (err) {
    field.classList.remove('busy');
    if (err.code === 'auth') {
      try { if (lockAudio) lockAudio.wrong(); } catch (e) { console.error(e); }
      buzz();
      wrong('');
      input.value = '';
      let swallowed = false;
      try { swallowed = await gate.wrong(); } catch (e) { console.error(e); }
      if (swallowed) return; // the night swallowed everything; stay locked
      busy = false;
      return;
    }
    busy = false;
    wrong(location.protocol === 'file:' ? 'Open this through a web server (see README).' : 'Couldn’t reach the story. Check your connection.');
    console.error(err);
  }
});

// Wrong password → a short buzz on phones. Android supports vibration; iPhones don't let websites vibrate,
// but toggling a native switch control gives a light haptic tap on iOS 18+ (best effort, silently ignored elsewhere).
function buzz() {
  try { if (navigator.vibrate && navigator.vibrate([30, 60, 30])) return; } catch { /* ignore */ }
  if (!matchMedia('(pointer: coarse)').matches) return;        // only phones & tablets
  try {
    if (!buzz.label) {
      const label = document.createElement('label');
      label.className = 'sr haptic';
      label.setAttribute('aria-hidden', 'true');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.setAttribute('switch', '');
      box.tabIndex = -1;
      label.append(box);
      document.body.append(label);
      buzz.label = label;
    }
    const keep = () => { if (document.activeElement !== input) input.focus({ preventScroll: true }); };
    buzz.label.click(); keep();
    setTimeout(() => { buzz.label.click(); keep(); }, 110);
  } catch { /* ignore */ }
}

function wrong(msg) {
  field.classList.remove('wrong');
  void field.offsetWidth; // restart animation
  field.classList.add('wrong');
  hint.textContent = msg;
  input.select();
}

function relock() {
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
  location.hash = '';
  location.reload();
}

async function enter(story, restored, welcome = Promise.resolve()) {
  if (lockAudio) lockAudio.stop(restored ? 0 : 1.6); // the night's music fades as the story begins
  // story stylesheet was loading as "print" (non-blocking) — switch it on now
  const css = $('#story-css');
  css.media = 'all';
  if (!css.sheet) await new Promise((r) => { css.addEventListener('load', r, { once: true }); setTimeout(r, 1500); });

  buildAmbient();
  const { zones, navs, groups, ending } = createRenderer(vault).render(story, storyEl);

  const fade = document.createElement('div');
  fade.className = 'fade';
  storyEl.append(fade); // inside #story's stacking context so the ending text can sit above it

  const nav = new Nav(navs, { onLock: relock });
  const lockBtn = document.createElement('button');
  lockBtn.type = 'button';
  lockBtn.className = 'relock';
  lockBtn.setAttribute('aria-label', 'Lock');
  lockBtn.title = 'Lock';
  lockBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  lockBtn.addEventListener('click', relock);
  const corner = document.createElement('div');
  corner.className = 'corner';
  corner.append(soundBtn, lockBtn);
  document.body.append(corner);

  // ── scroll tracker: theme, soundtrack, timeline
  let pos = [];
  const measure = () => {
    pos = zones.map((z) => { const r = z.el.getBoundingClientRect(); return { z, top: r.top + scrollY, bottom: r.bottom + scrollY }; });
    nav.measure();
  };
  let theme = null;
  const html = document.documentElement;
  const track = (vh) => {
    const mid = scrollY + vh * 0.5;
    let th = theme || 'dawn', audio = null, nextAudio = null;
    for (const p of pos) {
      if (p.top <= mid && p.bottom > mid) {
        if (p.z.theme) th = p.z.theme;
        if ('audio' in p.z) audio = p.z.audio;
      } else if (!nextAudio && p.top > mid && p.z.audio) nextAudio = p.z.audio;
    }
    if (th !== theme) { theme = th; html.dataset.theme = th; }
    soundtrack.setZone(audio);
    if (nextAudio && nextAudio !== track.lastNext) { track.lastNext = nextAudio; soundtrack.prefetch(nextAudio); }
    nav.update(vh);
  };

  const motion = new Motion(track);
  const origMeasure = motion.measure.bind(motion);
  motion.measure = () => { origMeasure(); measure(); };

  // the closing grey-out
  const endScene = () => ending._scene;
  const media = new Media(vault, {
    onReady: (m) => { if (m.closest('.gallery')) motion.remeasureSoon(); },
    onSound: (on) => soundtrack.duck(on),
  });

  motion.add(storyEl);
  endScene().onP = (p) => {
    const g = Math.min(1, p / 0.3), w = Math.min(1, Math.max(0, (p - 0.18) / 0.32));
    fade.style.setProperty('--w', w.toFixed(3));
    fade.style.setProperty('backdrop-filter', g > 0.001 ? `grayscale(${g.toFixed(3)})` : 'none');
    fade.style.setProperty('-webkit-backdrop-filter', g > 0.001 ? `grayscale(${g.toFixed(3)})` : 'none');
    fade.classList.toggle('on', g > 0.001);
  };

  // First screen's media gets priority; everything else streams as you approach it.
  const firstGroups = groups.slice(0, 2);
  const critical = firstGroups.flatMap((g) => [...g.querySelectorAll('.m[data-src]')]);
  const ready = media.preload(critical);
  media.watch(groups);

  // ── reveal
  storyEl.hidden = false;
  document.body.classList.remove('locked');
  measure();
  motion.measure();

  const go = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    const i = id ? navs.findIndex((n) => n.el.id === id) : -1;
    if (i >= 0) nav.go(i); else scrollTo(0, 0);
    motion.request();
  };

  if (restored) {
    soundtrack.primeOnFirstGesture();
    lock.classList.add('gone');
    if (sky) sky.stop();
    go();
  } else {
    await Promise.race([welcome, sleep(4000)]);   // let "Welcome" finish writing (the story is ready behind it)
    lock.classList.add('warping');
    go();
    await Promise.all([sky ? sky.warp() : sleep(700), Promise.race([ready, sleep(1800)])]);
    lock.classList.add('gone');
    setTimeout(() => { if (sky) sky.stop(); }, 1200);
  }
  document.body.classList.add('entered');
  setTimeout(() => lock.remove(), 1500);
  addEventListener('load', () => motion.measure());
}

const ambientThemes = ['dawn', 'midnight', 'ivory', 'sky', 'lullaby'];
function buildAmbient() {
  const amb = $('#ambient');
  const rnd = (a, b) => (a + Math.random() * (b - a)).toFixed(2);
  for (const t of ambientThemes) {
    const layer = document.createElement('div');
    layer.className = 'amb amb-' + t;
    const n = { dawn: 4, midnight: 46, ivory: 3, sky: 0, lullaby: 30 }[t];
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i');
      p.style.setProperty('--x', rnd(0, 100) + '%');
      p.style.setProperty('--y', rnd(0, 100) + '%');
      p.style.setProperty('--s', rnd(0.4, 1.4));
      p.style.setProperty('--d', rnd(0, 12) + 's');
      p.style.setProperty('--t', rnd(14, 30) + 's');
      layer.append(p);
    }
    amb.append(layer);
  }
}

// Same tab refreshed? Skip the password (the key lives only in this tab's session storage).
(async () => {
  let saved = null;
  await Promise.race([extrasReady, sleep(3000)]);
  if (gate.consumed) return;
  try { saved = sessionStorage.getItem(KEY); } catch { /* ignore */ }
  if (!saved) return;
  busy = true;
  try {
    const { story } = await vault.restore(saved);
    await enter(story, true);
  } catch {
    try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
    busy = false;
  }
})();
