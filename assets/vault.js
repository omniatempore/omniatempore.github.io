// Main-thread side of the vault: talks to the worker, caches decrypted media as blob: URLs.

export class Vault {
  constructor(workerUrl) {
    this.worker = new Worker(workerUrl);
    this.n = 0;
    this.wait = new Map();
    this.assets = {};
    this.blobs = new Map();
    this.urls = new Map();
    this.worker.onmessage = (e) => {
      const m = e.data;
      const p = this.wait.get(m.id);
      if (!p) return;
      this.wait.delete(m.id);
      if (m.ok) p.resolve(m.result);
      else { const err = new Error(m.message); err.code = m.code; p.reject(err); }
    };
    this.worker.postMessage({ op: 'prefetch' });
  }

  call(op, data) {
    const id = ++this.n;
    return new Promise((resolve, reject) => {
      this.wait.set(id, { resolve, reject });
      this.worker.postMessage({ id, op, data });
    });
  }

  async unlock(pw) { return this.#open(await this.call('unlock', { pw })); }
  async restore(raw) { return this.#open(await this.call('restore', { raw })); }

  #open(r) {
    const data = JSON.parse(r.json);
    this.assets = data.assets || {};
    return { story: data.story, raw: r.raw };
  }

  info(path) { return (path && this.assets[path]) || null; }

  blob(path) {
    let p = this.blobs.get(path);
    if (!p) {
      const a = this.info(path);
      p = a ? this.call('get', { f: a.f, mime: a.mime })
            : Promise.reject(Object.assign(new Error('Missing file: ' + path), { code: 'missing' }));
      p.catch(() => this.blobs.delete(path));
      this.blobs.set(path, p);
    }
    return p;
  }

  url(path) {
    let p = this.urls.get(path);
    if (!p) {
      p = this.blob(path).then((b) => URL.createObjectURL(b));
      p.catch(() => this.urls.delete(path));
      this.urls.set(path, p);
    }
    return p;
  }
}
