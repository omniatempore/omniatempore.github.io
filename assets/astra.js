// ✦  Per aspera.
'use strict';

const enc = new TextEncoder(), dec = new TextDecoder();
const SAVE = 'astra';
const S = {
  h: 'font: 300 15px Georgia, serif; letter-spacing: .45em; color: #c9cfee; padding: 12px 0 2px;',
  p: 'font: italic 13px/1.6 Georgia, serif; color: #8f96b8;',
  code: 'font: 12px/1.8 ui-monospace, Menlo, monospace; color: #b9c0e6; letter-spacing: .12em;',
  big: 'font: 300 24px Georgia, serif; letter-spacing: .3em; color: #fff3e0; text-shadow: 0 0 14px #ffcf8a; padding: 10px 0;',
  no: 'font: italic 13px Georgia, serif; color: #b46a7a;',
};
const NO = ['Non.', 'Stellae tacent.', 'Nondum.', 'Not that.', 'The sky does not answer to that.', 'Erras, viator.', 'Iterum.', 'Silence.'];

let dataP = null, state = null, busy = false, artifact = null, noCount = 0;
let getSky = () => null, getGate = () => null, getAudio = () => null;

const u8 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64 = (u) => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s); };
const cat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
const norm = (s) => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const say = (style, text) => console.log('%c%s', style, text);
const sound = (kind, step) => { try { const a = getAudio(); if (a && a.astra) a.astra(kind, step); } catch { /* ignore */ } };
const ink = (text, opts) => { try { const g = getGate(); if (g && g.inscribe && text) g.inscribe(text, opts); } catch { /* ignore */ } };
async function sha256hex(text) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A faint column of four-pointed stars at the edge of the sky: one for every step taken, none for those ahead.
function column(n, fresh) {
  let el = document.querySelector('.astra-trail');
  if (!n) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.className = 'astra-trail'; el.setAttribute('aria-hidden', 'true'); document.body.append(el); }
  while (el.children.length > n) el.lastChild.remove();
  while (el.children.length < n) {
    const i = document.createElement('i');
    if (fresh && el.children.length === n - 1) i.className = 'born';
    el.append(i);
  }
}

function data() {
  if (!dataP) {
    dataP = fetch(new URL('./astra.json', import.meta.url), { cache: 'no-cache', credentials: 'omit' })
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    dataP.catch(() => { dataP = null; });
  }
  return dataP;
}

// ── crypto: [16-byte IV][AES-256-CTR][HMAC-SHA256], same format as the generator ──
const hkey = (raw) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
async function sub(K) {
  const k = await hkey(K);
  return [new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode('enc'))),
          new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode('mac')))];
}
async function pbkdf(text, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(text), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 512));
  return [bits.slice(0, 32), bits.slice(32)];
}
async function open(ek, mk, blob) {
  if (blob.length < 48) return null;
  const body = blob.subarray(0, blob.length - 32);
  if (!(await crypto.subtle.verify('HMAC', await hkey(mk), blob.subarray(blob.length - 32), body))) return null;
  const k = await crypto.subtle.importKey('raw', ek, 'AES-CTR', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CTR', counter: body.slice(0, 16), length: 32 }, k, body.subarray(16)));
}
async function payload(d, i, K) {
  const [ek, mk] = await sub(K);
  const b = await open(ek, mk, u8(d.s[i - 1].p));
  return b && JSON.parse(dec.decode(b));
}

// ── progress ──
async function current() {
  if (state) return state;
  const d = await data();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(SAVE)); } catch { /* ignore */ }
  if (saved && saved.i >= 1 && saved.i <= d.s.length && saved.k) {
    try {
      const K = u8(saved.k), p = await payload(d, saved.i, K);
      if (p) return (state = { i: saved.i, K, p });
    } catch { /* fall through to the beginning */ }
  }
  const K = u8(d.k);
  return (state = { i: 1, K, p: await payload(d, 1, K) });
}
function save() { try { localStorage.setItem(SAVE, JSON.stringify({ i: state.i, k: b64(state.K) })); } catch { /* ignore */ } }

function show(lines) {
  for (const l of lines) {
    if (typeof l === 'string') say(S.p, l);
    else if (l.h) say(S.h, l.h);
    else if (l.code) say(S.code, l.code);
    else if (l.big) say(S.big, l.big);
  }
}

// ── what each stage does to the world ──
async function apply(st, loud) {
  const sky = getSky();
  if (sky) sky.onTap = null;
  const last = st.i >= (await data()).s.length;
  column(st.i - 1, loud);
  if (sky && sky.crown) sky.crown(last ? ['Sco', 'Leo'] : null, last && loud);
  for (const f of st.p.fx || []) {
    try {
      if (f.t === 'wire') {
        fetch(new URL('../favicon.svg', import.meta.url), { cache: 'no-store', credentials: 'omit', headers: { 'X-Nuntius': f.v } }).catch(() => {});
      } else if (f.t === 'umbra') {
        if (!document.querySelector('i.umbra')) {
          const el = document.createElement('i');
          el.className = 'umbra';
          el.hidden = true;
          el.dataset.numeri = f.v;
          document.body.append(el);
        }
      } else if (f.t === 'store') {
        localStorage.setItem(f.k, f.v);
      } else if (f.t === 'file') {
        if (loud) { await fetchArtifact(st, f); say(S.code, artifact.url); }
      } else if (f.t === 'beacon') {
        (await import('./sky.js')).setSignal(f.v);
      } else if (f.t === 'telescope') {
        window.telescopium = telescope(st, f);
      } else if (f.t === 'touch') {
        if (sky) sky.onTap = (star) => {
          sound('touch');
          if (star) run(`star:${star.ra.toFixed(2)}:${star.dec.toFixed(2)}`, { quiet: true }).catch(() => {});
        };
      } else if (f.t === 'finale' && loud) {
        shower();
      }
    } catch (err) { console.error(err); }
  }
}

async function fetchArtifact(st, f) {
  if (artifact && artifact.src === f.src) return artifact;
  const r = await fetch(new URL('./' + f.src, import.meta.url), { credentials: 'omit' });
  const [ek, mk] = await sub(st.K);
  const body = await open(ek, mk, new Uint8Array(await r.arrayBuffer()));
  if (!body) throw new Error('The signal is corrupted.');
  if (artifact) URL.revokeObjectURL(artifact.url);
  artifact = { src: f.src, name: f.name, url: URL.createObjectURL(new Blob([body], { type: f.mime })) };
  return artifact;
}

function shower() {
  const sky = getSky();
  if (!sky || !sky.running || !sky.spawn) return;
  for (let n = 0; n < 30; n++) setTimeout(() => { try { sky.spawn(performance.now(), true); } catch { /* ignore */ } }, 1800 + n * 260 + Math.random() * 200);
}

// ── the telescope ──
const nums = (s) => (String(s).replace(/−/g, '-').match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
function sexa(v) {
  const n = nums(v);
  if (!n.length) return NaN;
  const a = Math.abs(n[0]) + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
  return /^\s*[-−]/.test(String(v)) ? -a : a;
}
function parseRA(v) {
  if (typeof v === 'number') return v <= 24 ? [v * 15, v] : [v];
  const s = String(v), x = sexa(s);
  if (isNaN(x)) return [];
  if (/°|deg/i.test(s)) return [x];
  if (/h/i.test(s) || /:/.test(s) || nums(s).length > 1) return [x * 15];
  return x <= 24 ? [x * 15, x] : [x];
}
function parseDec(v) {
  if (typeof v === 'number') return [v];
  const x = sexa(v);
  return isNaN(x) ? [] : [x];
}
function telescope(st, f) {
  return function telescopium(ra, de) {
    (async () => {
      if (ra === undefined || de === undefined) { say(S.p, 'telescopium(α, δ): right ascension, then declination.'); return; }
      const cells = new Map();
      for (const a of parseRA(ra)) for (const d of parseDec(de)) {
        if (!isFinite(a) || !isFinite(d) || Math.abs(d) > 90) continue;
        cells.set(`${((Math.round(a) % 360) + 360) % 360}|${Math.round(d) || 0}`, { ra: ((a % 360) + 360) % 360, dec: d });
      }
      const sky = getSky();
      for (const [c, at] of cells) {
        const [ek, mk] = await pbkdf(c, cat(st.K, enc.encode('T')), f.it);
        for (const blob of f.cells) {
          const b = await open(ek, mk, u8(blob));
          if (b) {
            if (sky && sky.ring) sky.ring('scope-hit', at, 6);
            sound('scope');
            show(JSON.parse(dec.decode(b)));
            return;
          }
        }
      }
      const first = cells.values().next().value;
      if (sky && sky.ring && first) sky.ring('scope', first, 3);
      say(S.p, 'Only the dark between the stars.');
    })().catch((err) => console.error(err));
    return '…';
  };
}

// ── the door ──
async function run(answer, { quiet = false } = {}) {
  if (busy) { if (!quiet) say(S.p, 'Patience. The sky is still listening.'); return false; }
  busy = true;
  try {
    const d = await data();
    const st = await current();
    const a = answer == null ? '' : norm(answer);
    if (!a || st.i >= d.s.length) {
      if (st.i === 1 && !run.greeted) { run.greeted = true; ink(st.p.ink); sound('touch'); }   // the door is found
      show(st.p.clue);
      await apply(st, true);
      return st.i >= d.s.length;
    }
    const [ek, mk] = await pbkdf(a, cat(st.K, new Uint8Array([st.i])), d.it);
    let next = null;
    for (const w of d.s[st.i - 1].w) { next = await open(ek, mk, u8(w)); if (next) break; }
    if (!next) {
      if (quiet) return false;
      const touch = (st.p.fx || []).find((x) => x.t === 'touch');
      if (touch && touch.nudge && touch.nudge.includes(await sha256hex(a))) say(S.p, 'You know its name. Now touch it.');
      else say(S.no, NO[noCount++ % NO.length]);
      sound('nope');
      return false;
    }
    const p = await payload(d, st.i + 1, next);
    state = { i: st.i + 1, K: next, p };
    save();
    const last = state.i >= d.s.length;
    sound(last ? 'finale' : 'solve', st.i);
    ink(p.ink, last ? { big: true, keep: false } : {});
    show(p.clue);
    await apply(state, true);
    return true;
  } finally { busy = false; }
}

function ad_astra(answer) { run(answer).catch((err) => console.error(err)); return '✦'; }
ad_astra.solve = (answer) => run(answer);
ad_astra.accipe = function accipe() {
  (async () => {
    const st = await current();
    const f = (st.p.fx || []).find((x) => x.t === 'file');
    if (!f) { say(S.p, 'There is nothing to take here.'); return; }
    const a = await fetchArtifact(st, f);
    const link = document.createElement('a');
    link.href = a.url;
    link.download = a.name;
    document.body.append(link);
    link.click();
    link.remove();
    say(S.code, a.url);
  })().catch((err) => console.error(err));
  return '✦';
};
ad_astra.oblivisci = function oblivisci() {
  try { localStorage.removeItem(SAVE); localStorage.removeItem('memoria.stellae'); } catch { /* ignore */ }
  document.querySelectorAll('i.umbra, .astra-trail').forEach((el) => el.remove());
  const sky = getSky();
  if (sky) { sky.onTap = null; if (sky.crown) sky.crown(null); }
  delete window.telescopium;
  import('./sky.js').then((m) => m.setSignal(null)).catch(() => {});
  state = null;
  return 'Oblivio.';
};

export function init(opts = {}) {
  if (opts.sky) getSky = opts.sky;
  if (opts.gate) getGate = opts.gate;
  if (opts.audio) getAudio = opts.audio;
  window.ad_astra = ad_astra;
  let saved = null;
  try { saved = localStorage.getItem(SAVE); } catch { /* ignore */ }
  if (saved) current().then((st) => apply(st, false)).catch(() => {});
}
