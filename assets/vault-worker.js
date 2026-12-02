// Runs off the main thread so key derivation and decryption never stutter the animations.
//
// Format of every .bin file:  [16-byte IV][AES-256-CTR ciphertext][32-byte HMAC-SHA256(IV || ciphertext)]
// Keys: PBKDF2-SHA256(password, salt, iterations) -> 64 bytes -> [AES key | HMAC key]
// Nothing in this file (or anywhere in the site) contains the password or the key.
'use strict';

const BASE = new URL('../vault/', self.location.href);
const enc = new TextEncoder();
let keys = null;
let metaP = null;
let storyP = null;

function fail(code, msg) { const e = new Error(msg || code); e.code = code; return e; }

function fetchBin(path, cache) {
  return fetch(new URL(path, BASE), { cache: cache || 'default', credentials: 'omit' }).then((r) => {
    if (!r.ok) throw fail(r.status === 404 ? 'missing' : 'net', 'HTTP ' + r.status);
    return r.arrayBuffer();
  }, () => { throw fail('net', 'offline'); });
}

// Start downloading the (encrypted) story the moment the lock screen appears.
function prefetch() {
  if (!metaP) {
    metaP = fetch(new URL('meta.json', BASE), { cache: 'no-cache', credentials: 'omit' })
      .then((r) => { if (!r.ok) throw fail('net', 'HTTP ' + r.status); return r.json(); }, () => { throw fail('net'); });
    metaP.catch(() => { metaP = null; });
  }
  if (!storyP) {
    storyP = fetchBin('story.bin', 'no-cache');
    storyP.catch(() => { storyP = null; });
  }
}

const b64e = (u8) => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function importKeys(raw) {
  if (!(raw instanceof Uint8Array) || raw.length !== 64) throw fail('auth');
  const [ek, mk] = await Promise.all([
    crypto.subtle.importKey('raw', raw.slice(0, 32), { name: 'AES-CTR' }, false, ['decrypt']),
    crypto.subtle.importKey('raw', raw.slice(32, 64), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']),
  ]);
  return { ek, mk };
}

async function open(buf, k) {
  const u = new Uint8Array(buf);
  if (u.length < 48) throw fail('auth', 'corrupt');
  const body = u.subarray(0, u.length - 32);
  const tag = u.subarray(u.length - 32);
  if (!(await crypto.subtle.verify('HMAC', k.mk, tag, body))) throw fail('auth');
  return crypto.subtle.decrypt({ name: 'AES-CTR', counter: u.slice(0, 16), length: 32 }, k.ek, u.subarray(16, u.length - 32));
}

async function finish(raw) {
  prefetch();
  const k = await importKeys(raw);
  const pt = await open(await storyP, k);
  keys = k;
  return { json: new TextDecoder().decode(pt), raw: b64e(raw) };
}

async function unlock(pw) {
  prefetch();
  const meta = await metaP;
  // capitals and extra spaces don't matter (must match tools/build.py)
  const norm = String(pw).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  const base = await crypto.subtle.importKey('raw', enc.encode(norm), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64d(meta.salt), iterations: meta.iter }, base, 512);
  return finish(new Uint8Array(bits));
}

async function get({ f, mime }) {
  if (!keys) throw fail('locked');
  const pt = await open(await fetchBin('m/' + f + '.bin'), keys);
  return new Blob([pt], { type: mime });
}

self.onmessage = async (e) => {
  const { id, op, data } = e.data || {};
  if (op === 'prefetch') { prefetch(); return; }
  try {
    let result;
    if (op === 'unlock') result = await unlock(data.pw);
    else if (op === 'restore') result = await finish(b64d(data.raw));
    else if (op === 'get') result = await get(data);
    else throw fail('op');
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, code: (err && err.code) || 'err', message: String((err && err.message) || err) });
  }
};
