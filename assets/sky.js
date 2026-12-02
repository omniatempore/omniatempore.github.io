// The real night sky, seen lying on your back looking straight up.
//
//  • 5,044 real stars (to magnitude 6 — everything the naked eye can see) with true colours
//  • the 88 constellation figures, slowly breathing in and out of view
//  • the Milky Way, computed from the galactic plane
//  • starts at roughly the actual sky for the visitor's date & time, then turns around the
//    celestial pole (sped up ~120×, so you can watch the Earth rotate)
//  • shooting stars, gentle parallax, and the night-to-dawn transition on unlock

import { STARS, LINES, NAMES } from './sky-data.js';

const D = Math.PI / 180;
const TAU = Math.PI * 2;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

const LATITUDE = 38;                    // observer latitude (°N). 38 ≈ middle of the USA.
const SPEED = reduced ? 0.01 : 0.5;     // sky rotation, degrees per second (the real sky: 0.0042)
const ZENITH_AT_CORNER = 72;            // how much sky fits on screen (° from the centre of view to the corners)
const VIEW_ALT = 50, VIEW_AZ = 0;       // where you start out looking: 50° up, facing north (the sky wheels around the pole)
const MIN_ALT = 32, MAX_ALT = 89.5;     // how low / high you can drag the view
const BEACON = { ra: 222.676, dec: 74.156 }; // Kochab (β Ursae Minoris), the Morse-code star

const sinL = Math.sin(LATITUDE * D), cosL = Math.cos(LATITUDE * D);
const rand = (a, b) => a + Math.random() * (b - a);

// The star that is out of place: it turns with the sky, but it speaks in Morse code.
// Written as dots and dashes: a space separates letters, " / " separates words.
const MORSE_UNIT = 0.42;                     // seconds per dot (slow enough not to look like signalling at first)
function morseTimeline(code) {
  const seg = [];                            // [on?, units]
  code.trim().split(/\s*\/\s*/).forEach((word, wi) => {
    if (wi) seg[seg.length - 1][1] = 7;      // gap between words
    word.split(/\s+/).forEach((letter, ci) => {
      if (ci) seg[seg.length - 1][1] = 3;    // gap between letters
      for (const sym of letter) seg.push([true, sym === '.' ? 1 : 3], [false, 1]);
    });
  });
  seg[seg.length - 1][1] = 16;               // long pause, then repeat
  const total = seg.reduce((a, s) => a + s[1], 0);
  return { seg, total };
}
const DEFAULT_SIGNAL = '...- .. .- -- / ...- .. -.. . ...';
let SIGNAL = morseTimeline(DEFAULT_SIGNAL);
export function setSignal(code) { SIGNAL = morseTimeline(code || DEFAULT_SIGNAL); }
export function morseOn(t) {                 // is the beacon lit at time t (seconds)?
  let u = (t / MORSE_UNIT) % SIGNAL.total;
  for (const [on, n] of SIGNAL.seg) { if (u < n) return on; u -= n; }
  return false;
}

const COLORS = [ // by B–V colour index: hot blue → cool orange
  [-9, '165,190,255'], [0.0, '196,212,255'], [0.3, '232,236,255'],
  [0.6, '255,246,228'], [1.0, '255,224,186'], [99, '255,200,155'],
];
const colorIndex = (bv) => { let i = 0; while (bv > COLORS[i][0]) i++; return i; };

// Local sidereal time (degrees) for "now", with longitude guessed from the time zone.
function siderealNow() {
  const jd = Date.now() / 86400000 + 2440587.5;
  const gmst = 280.46061837 + 360.98564736629 * (jd - 2451545.0);
  const lon = -new Date().getTimezoneOffset() / 4; // minutes → degrees
  return (((gmst + lon) % 360) + 360) % 360;
}

// Galactic (l, b) → equatorial (ra, dec), degrees.
function galToEq(l, b) {
  const raN = 192.85948 * D, decN = 27.12825 * D, lN = 122.93192 * D;
  l *= D; b *= D;
  const sd = Math.sin(b) * Math.sin(decN) + Math.cos(b) * Math.cos(decN) * Math.cos(lN - l);
  const y = Math.cos(b) * Math.sin(lN - l);
  const x = Math.sin(b) * Math.cos(decN) - Math.cos(b) * Math.sin(decN) * Math.cos(lN - l);
  return [((raN + Math.atan2(y, x)) / D + 360) % 360, Math.asin(sd) / D];
}

function sprite(rgb, size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const h = size / 2;
  const grd = g.createRadialGradient(h, h, 0, h, h, h);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.1, `rgba(${rgb},.9)`);
  grd.addColorStop(0.3, `rgba(${rgb},.22)`);
  grd.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return c;
}

function point(ra, dec) {
  return { ra: ra * D, sd: Math.sin(dec * D), cd: Math.cos(dec * D), x: 0, y: 0, v: false };
}

export class Sky {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.mx = 0; this.my = 0; this.px = 0; this.py = 0;
    this.shoot = [];
    this.beacon = 0;
    this.glow = [];
    this.marks = [];                       // transient rings: taps, telescope sightings, novae
    this.crowned = null;                   // a constellation picked out in gold (the end of the hunt)
    this.boost = 0;                        // extra sky rotation (degrees) when time is rushed forward
    this.onTap = null;                     // set by whoever wants to know which star was touched
    this.next = performance.now() + rand(1500, 3500);
    this.warpAt = 0;
    this.running = false;
    this.lst0 = siderealNow();
    this.frame = this.frame.bind(this);
    this.onMove = (e) => {
      const p = e.touches ? e.touches[0] : e;
      this.mx = (p.clientX / innerWidth - 0.5) * 2;
      this.my = (p.clientY / innerHeight - 0.5) * 2;
    };
    this.onResize = () => { clearTimeout(this.rt); this.rt = setTimeout(() => this.size(), 120); };

    // look around by dragging (mouse or finger), with a little momentum
    this.az = VIEW_AZ * D; this.alt = VIEW_ALT * D; this.vaz = 0; this.valt = 0; this.drag = null;
    this.onDown = (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), x0: e.clientX, y0: e.clientY, t0: performance.now() };
      this.vaz = this.valt = 0;
      try { this.c.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.c.classList.add('dragging');
    };
    this.onDrag = (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      const k = 2 / this.S;                                  // radians per pixel at the centre of view
      const dx = e.clientX - d.x, dy = e.clientY - d.y, now = performance.now();
      const daz = -dx * k, dalt = dy * k;
      this.look(daz, dalt);
      const dt = Math.max(8, now - d.t);
      this.vaz = (daz / dt) * 16; this.valt = (dalt / dt) * 16;
      d.x = e.clientX; d.y = e.clientY; d.t = now;
    };
    this.onUp = (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const d = this.drag;
      if (this.onTap && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 7 && performance.now() - d.t0 < 450) this.tap(e.clientX, e.clientY);
      if (performance.now() - this.drag.t > 80) this.vaz = this.valt = 0;
      this.drag = null;
      this.c.classList.remove('dragging');
    };

    // stars
    this.stars = [];
    for (let i = 0; i < STARS.length; i += 4) {
      const mag = STARS[i + 2];
      const s = point(STARS[i], STARS[i + 1]);
      s.mag = mag;
      s.ra0 = STARS[i]; s.dec0 = STARS[i + 1];
      s.r = Math.min(3.6, Math.max(0.4, 2.95 - 0.42 * mag));
      s.a = Math.min(1, Math.max(0.2, 1.22 - 0.14 * mag));
      s.ci = colorIndex(STARS[i + 3]);
      s.tw = rand(0.8, 3.2);
      s.ph = rand(0, TAU);
      this.stars.push(s);
    }
    this.stars.sort((a, b) => a.ci - b.ci);
    let best = Infinity;
    for (const st of this.stars) {
      const dra = ((st.ra / D - BEACON.ra + 540) % 360 - 180) * Math.cos(BEACON.dec * D);
      const dd = Math.asin(st.sd) / D - BEACON.dec;
      const e = dra * dra + dd * dd;
      if (e < best) { best = e; this.beaconStar = st; }
    }
    this.sprites = COLORS.map(([, rgb]) => sprite(rgb));

    // constellations
    this.figures = LINES.map(([id, polys]) => ({
      id,
      ph: rand(0, TAU),
      sp: rand(0.12, 0.22),
      polys: polys.map((flat) => { const pts = []; for (let k = 0; k < flat.length; k += 2) pts.push(point(flat[k], flat[k + 1])); return pts; }),
    }));
    const fig = Object.fromEntries(this.figures.map((f) => [f.id, f]));
    this.names = NAMES.filter((n) => n[4] <= 2 && fig[n[0]])
      .map(([id, name, ra, dec]) => Object.assign(point(ra, dec), { name: name.toUpperCase(), fig: fig[id] }));

    // Milky Way: soft clouds along the galactic plane, brightest towards the centre (Sagittarius)
    this.mw = [];
    this.dust = [];
    for (let l = 0; l < 360; l += 2.5) {
      const dc = Math.min(l, 360 - l);                               // distance from galactic centre
      const bright = 0.25 + 0.75 * Math.exp(-((dc / 70) ** 2));
      for (let k = 0; k < 3; k++) {
        const [ra, dec] = galToEq(l + rand(-1.5, 1.5), rand(-1, 1) * (4 + 6 * bright));
        this.mw.push(Object.assign(point(ra, dec), { deg: rand(7, 13) * (0.8 + bright * 0.5), a: bright * rand(0.5, 1) }));
      }
      if (dc < 90 && Math.random() < 0.7) {
        const [ra, dec] = galToEq(l + rand(-1, 1), rand(-1.5, 2.5));
        this.dust.push(Object.assign(point(ra, dec), { deg: rand(2.5, 5), a: rand(0.25, 0.55) * bright }));
      }
    }
    this.cloud = sprite('170,180,255', 64);
    this.mwc = document.createElement('canvas');
    this.mwx = this.mwc.getContext('2d');

    this.size();
  }

  size() {
    const dpr = this.dpr = Math.min(devicePixelRatio || 1, 2);
    const W = this.W = innerWidth, H = this.H = innerHeight;
    this.c.width = Math.round(W * dpr);
    this.c.height = Math.round(H * dpr);
    this.S = Math.hypot(W, H) / 2 / Math.tan((ZENITH_AT_CORNER / 2) * D); // stereographic scale
    this.mwc.width = Math.ceil(W / 4);
    this.mwc.height = Math.ceil(H / 4);
  }

  start() {
    if (this.running) return;
    this.running = true;
    addEventListener('pointermove', this.onMove, { passive: true });
    addEventListener('touchmove', this.onMove, { passive: true });
    addEventListener('resize', this.onResize);
    this.c.addEventListener('pointerdown', this.onDown);
    this.c.addEventListener('pointermove', this.onDrag);
    this.c.addEventListener('pointerup', this.onUp);
    this.c.addEventListener('pointercancel', this.onUp);
    this.t0 = performance.now();
    requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    removeEventListener('pointermove', this.onMove);
    removeEventListener('touchmove', this.onMove);
    removeEventListener('resize', this.onResize);
    this.c.removeEventListener('pointerdown', this.onDown);
    this.c.removeEventListener('pointermove', this.onDrag);
    this.c.removeEventListener('pointerup', this.onUp);
    this.c.removeEventListener('pointercancel', this.onUp);
    this.c.width = this.c.height = 1;
  }

  // Light from dissolving handwriting: embers rise, cool from red to starlight, and fade into the sky.
  embers(rects, amount = 1) {
    const now = performance.now();
    for (const r of rects) {
      const n = Math.round(Math.min(90, r.width / 4) * amount);
      for (let i = 0; i < n; i++) {
        this.glow.push({
          x: rand(r.left + r.width * 0.04, r.right - r.width * 0.04),
          y: rand(r.top + r.height * 0.28, r.bottom - r.height * 0.28),
          vx: rand(-14, 14), vy: rand(-48, -12),
          born: now + rand(0, 700), life: rand(2200, 4600), r: rand(0.6, 1.7), ph: rand(0, TAU),
        });
      }
    }
  }

  // The right password: the night gives way to dawn. The stars fade and the sky warms from indigo through
  // rose and gold until everything is the soft peach of the first chapter.
  warp() {
    this.warpAt = performance.now();
    this.sunDur = reduced ? 900 : 3600;
    return new Promise((res) => setTimeout(res, this.sunDur - (reduced ? 0 : 500)));
  }

  sunrise(ctx, W, H, k, layer) {
    const e = k * k * (3 - 2 * k);
    // the sky, top → middle → horizon, at each moment of the dawn
    const keys = [
      [0.00, [7, 10, 28], [11, 15, 42], [26, 21, 53]],
      [0.30, [22, 26, 70], [70, 48, 104], [158, 82, 112]],
      [0.58, [96, 112, 172], [214, 146, 162], [250, 170, 126]],
      [0.80, [236, 214, 222], [255, 222, 206], [255, 206, 172]],
      [1.00, [255, 247, 242], [255, 240, 232], [255, 228, 216]],
    ];
    let i = 0;
    while (i < keys.length - 2 && e > keys[i + 1][0]) i++;
    const [k0, ...a] = keys[i], [k1, ...b] = keys[i + 1];
    const f = Math.min(1, Math.max(0, (e - k0) / (k1 - k0)));
    const col = (j) => `rgb(${a[j].map((v, n) => Math.round(v + (b[j][n] - v) * f)).join(',')})`;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = layer === 'sky' ? Math.min(1, k * 3) : Math.max(0, (k - 0.55) / 0.45) ** 2;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, col(0)); g.addColorStop(0.55, col(1)); g.addColorStop(1, col(2));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  // Stereographic projection centred on the zenith; north at the top, east on the left (as when looking up).
  look(daz, dalt) {
    this.az = (this.az + daz) % TAU;
    this.alt = Math.min(MAX_ALT * D, Math.max(this.minAlt || MIN_ALT * D, this.alt + dalt));
  }

  // Orientation of the view: f = where you look, r = screen-right, u = screen-up (all in East/North/Up).
  basis() {
    const ca = Math.cos(this.alt), sa = Math.sin(this.alt), cz = Math.cos(this.az), sz = Math.sin(this.az);
    this.f = [ca * sz, ca * cz, sa];
    this.r = [cz, -sz, 0];
    this.u = [-sz * sa, -cz * sa, ca];
  }

  // Stereographic projection centred on the view direction.
  projectENU(E, N, U, p, cx, cy) {
    const f = this.f, r = this.r, u = this.u;
    const d = E * f[0] + N * f[1] + U * f[2];
    if (d < -0.35) { p.v = false; return false; }
    const k = this.S / (1 + d);
    p.x = cx + (E * r[0] + N * r[1] + U * r[2]) * k;
    p.y = cy - (E * u[0] + N * u[1] + U * u[2]) * k;
    p.k = k;
    p.v = p.x > -60 && p.y > -60 && p.x < this.W + 60 && p.y < this.H + 60;
    return p.v;
  }

  project(p, lst, cx, cy) {
    const H = lst - p.ra;
    const cH = Math.cos(H);
    const E = -p.cd * Math.sin(H);
    const N = cosL * p.sd - sinL * p.cd * cH;
    const U = sinL * p.sd + cosL * p.cd * cH;
    p.U = U;
    if (U < -0.02) { p.v = false; return false; }     // below the horizon
    return this.projectENU(E, N, U, p, cx, cy);
  }

  // ── marks left by the curious ──
  // Pick out one constellation in gold. With fly = true, time rushes forward until it has risen, the view
  // swings round to it and lowers toward the horizon, and the figure draws itself in, line by line.
  crown(id, fly) {
    if (!id) { this.crowned = null; this.minAlt = 0; return; }
    const fig = this.figures.find((f) => f.id === id);
    if (!fig) return;
    const pts = fig.polys.flat();
    const c = pts.reduce((a, p) => { a.x += p.cd * Math.cos(p.ra); a.y += p.cd * Math.sin(p.ra); a.z += p.sd; return a; }, { x: 0, y: 0, z: 0 });
    const ra = Math.atan2(c.y, c.x) / D, dec = Math.atan2(c.z, Math.hypot(c.x, c.y)) / D;
    const brightest = new Map();
    for (const p of pts) {                       // the real stars at the figure's corners, to light them up too
      let best = null, bd = 0.6;
      for (const st of this.stars) {
        if (st.mag > 4.5) continue;
        const d = Math.hypot(((st.ra0 - p.ra / D + 540) % 360 - 180) * p.cd, st.dec0 - Math.asin(p.sd) / D);
        if (d < bd) { bd = d; best = st; }
      }
      if (best) brightest.set(best, true);
    }
    const now = performance.now();
    this.crowned = { fig, stars: [...brightest.keys()], centre: point(ra, dec), born: fly ? Infinity : now - 1e6, fly: !!fly, t0: now };
    this.minAlt = 6 * D;
  }
  // Each frame while flying: rush the sky round until the figure is up, then glide the view onto it.
  steerToCrown(lst, now, dt) {
    const c = this.crowned;
    if (!c || !c.fly) return;
    const p = c.centre, H = lst - p.ra, cH = Math.cos(H);
    const E = -p.cd * Math.sin(H), N = cosL * p.sd - sinL * p.cd * cH, U = sinL * p.sd + cosL * p.cd * cH;
    const peak = Math.PI / 2 - Math.abs(LATITUDE * D - Math.asin(p.sd));      // its highest altitude
    const high = Math.asin(U) > Math.min(peak - 4 * D, 14 * D) && Math.abs(Math.sin(H / 2)) < 0.35;
    if (!high && c.born === Infinity) this.boost += dt * 70;                    // time rushes forward
    // while it is still below the horizon, wait facing the meridian, where it will rise highest
    const az = high ? Math.atan2(E, N) : (Math.asin(p.sd) < LATITUDE * D ? Math.PI : 0);
    const alt = high ? Math.asin(U) : peak;
    let daz = az - this.az; daz = Math.atan2(Math.sin(daz), Math.cos(daz));
    const wantAlt = Math.max(this.minAlt, Math.min(MAX_ALT * D, alt + 3 * D));
    const k = Math.min(1, dt * 1.6);
    this.az += daz * k; this.alt += (wantAlt - this.alt) * k;
    if (high && c.born === Infinity && Math.abs(daz) < 0.08) c.born = now;   // in view: start drawing it
    if (c.born !== Infinity && now - c.born > 5000) c.fly = false;           // hand the view back
  }
  drawCrown(ctx, lst, cx, cy, now, t, fade) {
    const c = this.crowned;
    if (!c || c.born === Infinity) return;
    const k = Math.max(0, Math.min(1, (now - c.born) / 3600));
    const glow = 0.75 + 0.25 * Math.sin(t * 1.3);
    ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(255,214,150,${(0.62 * glow * fade).toFixed(3)})`;
    ctx.shadowColor = 'rgba(255,190,110,.8)'; ctx.shadowBlur = 10;
    ctx.beginPath();
    for (const poly of c.fig.polys) {
      const segs = (poly.length - 1) * k;
      for (let i = 0; i < Math.ceil(segs); i++) {
        const a = poly[i], b = poly[i + 1];
        this.project(a, lst, cx, cy); this.project(b, lst, cx, cy);
        if (!a.v || !b.v) continue;
        const f = Math.min(1, segs - i);
        ctx.moveTo(a.x, a.y); ctx.lineTo(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
      }
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    for (const st of c.stars) {
      if (!st.v) continue;
      const r = (st.mag < 1.5 ? 5.5 : 3.2) * (0.9 + 0.1 * glow) * k;
      ctx.globalAlpha = Math.min(1, 0.9 * fade);
      ctx.drawImage(this.sprites[4], st.x - r * 4, st.y - r * 4, r * 8, r * 8);
    }
    const n = this.names.find((x) => x.fig === c.fig);
    if (n && this.project(n, lst, cx, cy) && k > 0.6) {
      ctx.globalAlpha = Math.min(1, (k - 0.6) / 0.4) * fade;
      ctx.fillStyle = 'rgba(255,222,170,.95)';
      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
      ctx.textAlign = 'center';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
      ctx.fillText(n.name, n.x, n.y);
    }
    ctx.globalAlpha = 1;
  }
  // a ring on the sky: at a screen point (tap) or at a place in the heavens (telescope, nova)
  ring(kind, at, life = 2.2) {
    const m = { kind, born: performance.now(), life };
    if (at.ra !== undefined) m.p = point(at.ra, at.dec); else { m.x = at.x; m.y = at.y; }
    this.marks.push(m);
    if (this.marks.length > 40) this.marks.shift();
  }
  tap(x, y) {
    let best = null, bd = 24;
    for (const s of this.stars) {
      if (!s.v || s.mag > 5 || s.U < 0.02) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bd) { bd = d; best = s; }
    }
    this.ring('tap', best ? { x: best.x, y: best.y } : { x, y }, 1.2);
    try { this.onTap(best ? { ra: best.ra0, dec: best.dec0, mag: best.mag } : null); } catch (err) { console.error(err); }
  }
  drawMarks(ctx, lst, cx, cy, now, t, fade) {
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const m = this.marks[i], age = (now - m.born) / 1000;
      if (age > m.life) { this.marks.splice(i, 1); continue; }
      let x = m.x, y = m.y;
      if (m.p) { if (!this.project(m.p, lst, cx, cy)) continue; x = m.p.x; y = m.p.y; }
      const k = age / m.life, a = (1 - k) * fade;
      ctx.lineWidth = 1;
      if (m.kind === 'tap') {
        ctx.globalAlpha = a * 0.7;
        ctx.strokeStyle = 'rgba(190,205,255,.9)';
        ctx.beginPath(); ctx.arc(x, y, 6 + age * 46, 0, TAU); ctx.stroke();
      } else {                                              // telescope reticle: gold when it finds something
        const hit = m.kind === 'scope-hit', R = 34 - 8 * Math.min(1, age * 3);
        ctx.globalAlpha = a * (hit ? 0.95 : 0.6) * (0.85 + 0.15 * Math.sin(age * 12));
        ctx.strokeStyle = hit ? 'rgba(255,214,150,1)' : 'rgba(170,190,255,1)';
        ctx.beginPath(); ctx.arc(x, y, R, 0, TAU);
        for (let q = 0; q < 4; q++) {
          const ang = q * Math.PI / 2;
          ctx.moveTo(x + Math.cos(ang) * (R + 4), y + Math.sin(ang) * (R + 4));
          ctx.lineTo(x + Math.cos(ang) * (R + 14), y + Math.sin(ang) * (R + 14));
        }
        ctx.stroke();
        if (hit) { ctx.globalAlpha = a * 0.5; ctx.drawImage(this.sprites[4], x - R, y - R, R * 2, R * 2); }
      }
    }
    ctx.globalAlpha = 1;
  }

  // Kochab blinks its Morse message while turning with the rest of the sky.
  drawBeacon(s, t) {
    const ctx = this.ctx;
    // subtle: when "off" it looks like any bright star; when "on" it swells only a little
    this.beacon += ((morseOn(t) ? 1 : 0) - this.beacon) * 0.3;
    const b = this.beacon, haze = s.U < 0.12 ? Math.max(0, s.U / 0.12) : 1;
    const r = s.r * (1 + 0.38 * b);
    ctx.globalAlpha = (0.55 + 0.35 * b) * haze;
    ctx.drawImage(this.sprites[3], s.x - r * 4.6, s.y - r * 4.6, r * 9.2, r * 9.2);
    ctx.globalAlpha = (0.5 + 0.4 * b) * haze;
    ctx.fillStyle = '#fff6e6';
    ctx.beginPath(); ctx.arc(s.x, s.y, r * 0.5, 0, TAU); ctx.fill();
  }

  horizon(ctx, cx, cy, fade = 1) {
    const pts = [], p = {};
    for (let a = -100; a <= 100; a += 5) {
      const az = this.az + a * D;
      this.projectENU(Math.sin(az), Math.cos(az), 0, p, cx, cy);
      if (p.k) pts.push([p.x, p.y]);
    }
    if (!pts.length || Math.min(...pts.map((q) => q[1])) > this.H + 40) return;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], this.H + 200);
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.lineTo(pts[pts.length - 1][0], this.H + 200);
    ctx.closePath();
    const top = Math.min(...pts.map((q) => q[1]));
    const g = ctx.createLinearGradient(0, top - 1, 0, top + 160);
    // fade is baked into the colours (Safari ignores globalAlpha on a shadowed fill)
    g.addColorStop(0, `rgba(10,10,22,${fade})`); g.addColorStop(1, `rgba(2,2,5,${fade})`);
    ctx.fillStyle = g;
    ctx.globalAlpha = 1;
    ctx.shadowColor = `rgba(120,110,170,${(0.35 * fade).toFixed(3)})`;
    ctx.shadowBlur = 40;
    ctx.fill();
    ctx.restore();
  }

  // shower = true: a meteor of the shower at the end of the hunt, streaming from the top left to the bottom right
  spawn(now, shower = false) {
    const { W, H } = this;
    const dir = shower ? 1 : Math.random() < 0.5 ? -1 : 1;
    const ang = (shower ? rand(28, 38) : rand(16, 46)) * D;
    const speed = rand(900, 1700);
    const edge = Math.random() < 0.5;                       // shower meteors enter along the top or the left edge
    this.shoot.push({
      x: shower ? (edge ? rand(-W * 0.1, W * 0.55) : rand(-W * 0.15, W * 0.05)) : dir < 0 ? rand(W * 0.35, W * 1.05) : rand(-W * 0.05, W * 0.65),
      y: shower ? (edge ? rand(-H * 0.12, H * 0.02) : rand(-H * 0.05, H * 0.45)) : rand(-H * 0.05, H * 0.5),
      vx: dir * Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
      len: rand(110, 280), born: now, life: rand(550, 1100), w: rand(1, 2),
    });
    if (!shower) this.next = now + (Math.random() < 0.12 ? rand(200, 600) : rand(3000, 8000));
  }

  frame(now) {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const { ctx, W, H, dpr } = this;
    const t = (now - this.t0) / 1000;
    const dt = Math.min(0.1, (now - (this.lastNow || now)) / 1000); this.lastNow = now;
    const lst = (this.lst0 + t * SPEED + this.boost) * D;
    this.steerToCrown(lst, now, dt);

    this.px += (this.mx - this.px) * 0.035;
    this.py += (this.my - this.py) * 0.035;
    const cx = W / 2 - this.px * 14, cy = H / 2 - this.py * 10;
    if (!this.drag && (Math.abs(this.vaz) > 1e-5 || Math.abs(this.valt) > 1e-5)) {
      this.look(this.vaz, this.valt);
      this.vaz *= 0.93; this.valt *= 0.93;
    }
    this.basis();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const bg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) / 2);
    bg.addColorStop(0, '#070a1c'); bg.addColorStop(0.7, '#04060f'); bg.addColorStop(1, '#010207');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const sk = this.warpAt ? Math.min(1, (now - this.warpAt) / this.sunDur) : 0;   // sunrise progress
    const fade = 1 - Math.min(1, sk * 1.8);                                          // night fades out first
    if (sk) this.sunrise(ctx, W, H, sk, 'sky');

    const wp = 0;

    // Milky Way (drawn at quarter resolution — it's all soft light anyway)
    const m = this.mwx;
    m.setTransform(0.25, 0, 0, 0.25, 0, 0);
    m.clearRect(0, 0, W, H);
    m.globalCompositeOperation = 'lighter';
    for (const c of this.mw) {
      if (!this.project(c, lst, cx, cy)) continue;
      const r = c.deg * D * c.k;
      m.globalAlpha = 0.07 * c.a;
      m.drawImage(this.cloud, c.x - r, c.y - r, r * 2, r * 2);
    }
    m.globalCompositeOperation = 'destination-out';
    for (const c of this.dust) {
      if (!this.project(c, lst, cx, cy)) continue;
      const r = c.deg * D * c.k;
      m.globalAlpha = c.a;
      m.drawImage(this.cloud, c.x - r, c.y - r, r * 2, r * 2);
    }
    ctx.globalAlpha = fade;
    ctx.drawImage(this.mwc, 0, 0, W, H);

    // constellation figures — each one slowly breathes in and out of view
    if (!wp) {
      ctx.lineWidth = 0.8;
      ctx.lineCap = 'round';
      for (const f of this.figures) {
        const a = (0.05 + 0.16 * Math.max(0, Math.sin(t * f.sp + f.ph)) ** 2) * fade;
        f.a = a;
        ctx.strokeStyle = `rgba(160,180,255,${a.toFixed(3)})`;
        ctx.beginPath();
        for (const poly of f.polys) {
          let prev = null;
          for (const p of poly) {
            this.project(p, lst, cx, cy);
            if (prev && prev.v && p.v) { ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); }
            prev = p;
          }
        }
        ctx.stroke();
      }
      ctx.font = '500 9.5px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
      ctx.textAlign = 'center';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '3px';
      for (const n of this.names) {
        if (!this.project(n, lst, cx, cy)) continue;
        ctx.fillStyle = `rgba(190,200,255,${(n.fig.a * 1.1).toFixed(3)})`;
        ctx.fillText(n.name, n.x, n.y);
      }
    }

    // stars
    ctx.globalCompositeOperation = 'lighter';
    const wk = wp * wp * wp;
    let ci = -1;
    for (const s of this.stars) {
      if (!this.project(s, lst, cx, cy)) continue;
      const tw = s.mag < 3 ? 0.55 + 0.45 * Math.sin(t * s.tw + s.ph) : 0.75 + 0.25 * Math.sin(t * s.tw + s.ph);
      let a = s.a * tw * fade;
      if (a < 0.004) continue;
      if (s.U < 0.12) a *= Math.max(0, s.U / 0.12);       // stars dim into the horizon haze
      if (s === this.beaconStar && !sk) { this.drawBeacon(s, t); ci = -1; continue; }
      if (wp) {
        const dx = s.x - W / 2, dy = s.y - H / 2;
        const f = 1 + wk * (4 + (4 - Math.min(4, s.mag)) * 2);
        const f0 = 1 + Math.max(0, wk - 0.08) * (4 + (4 - Math.min(4, s.mag)) * 2);
        ctx.globalAlpha = Math.min(1, a + wp);
        ctx.strokeStyle = `rgb(${COLORS[s.ci][1]})`;
        ctx.lineWidth = s.r * (0.6 + wp);
        ctx.beginPath();
        ctx.moveTo(W / 2 + dx * f0, H / 2 + dy * f0);
        ctx.lineTo(W / 2 + dx * f, H / 2 + dy * f);
        ctx.stroke();
        continue;
      }
      ctx.globalAlpha = a;
      if (s.r < 0.95) {
        if (s.ci !== ci) { ci = s.ci; ctx.fillStyle = `rgb(${COLORS[ci][1]})`; }
        ctx.fillRect(s.x, s.y, s.r * 1.4, s.r * 1.4);
      } else {
        const r = s.r * (s.mag < 1.5 ? 6 : 4.5);
        ctx.drawImage(this.sprites[s.ci], s.x - r, s.y - r, r * 2, r * 2);
      }
    }
    ctx.globalAlpha = 1;
    if (!sk) { this.drawCrown(ctx, lst, cx, cy, now, t, fade); this.drawMarks(ctx, lst, cx, cy, now, t, fade); }

    // shooting stars
    if (!sk && !reduced && now > this.next) this.spawn(now);
    for (let i = this.shoot.length - 1; i >= 0; i--) {
      const s = this.shoot[i];
      const age = now - s.born;
      if (age > s.life) { this.shoot.splice(i, 1); continue; }
      const k = age / s.life;
      const x = s.x + s.vx * age / 1000, y = s.y + s.vy * age / 1000;
      const v = Math.hypot(s.vx, s.vy);
      const len = s.len * Math.min(1, k * 4);
      const tx = x - (s.vx / v) * len, ty = y - (s.vy / v) * len;
      const fade = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
      const lg = ctx.createLinearGradient(x, y, tx, ty);
      lg.addColorStop(0, `rgba(255,255,255,${(0.95 * fade).toFixed(3)})`);
      lg.addColorStop(0.3, `rgba(200,215,255,${(0.35 * fade).toFixed(3)})`);
      lg.addColorStop(1, 'rgba(200,215,255,0)');
      ctx.strokeStyle = lg; ctx.lineWidth = s.w; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.globalAlpha = fade;
      ctx.drawImage(this.sprites[2], x - 9, y - 9, 18, 18);
      ctx.globalAlpha = 1;
    }
    // embers
    for (let i = this.glow.length - 1; i >= 0; i--) {
      const g = this.glow[i];
      const age = now - g.born;
      if (age < 0) continue;
      if (age > g.life) { this.glow.splice(i, 1); continue; }
      const k = age / g.life, sec = age / 1000;
      const x = g.x + g.vx * sec + Math.sin(sec * 1.7 + g.ph) * 6;
      const y = g.y + g.vy * sec - 6 * sec * sec;
      const c = Math.min(1, Math.pow(k * 1.6, 0.8));          // red → starlight
      const rr = Math.round(255 - 30 * c), gg = Math.round(80 + 155 * c), bb = Math.round(105 + 150 * c);
      const a = Math.min(1, age / 250) * (1 - k * k) * (0.75 + 0.25 * Math.sin(sec * 9 + g.ph));
      ctx.globalAlpha = a;
      ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
      ctx.beginPath(); ctx.arc(x, y, g.r * (1 - k * 0.5), 0, TAU); ctx.fill();
      ctx.globalAlpha = a * 0.35;
      ctx.drawImage(this.sprites[c < 0.5 ? 5 : 2], x - g.r * 5, y - g.r * 5, g.r * 10, g.r * 10);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // horizon: when you look low, the ground rises dark with a faint glow above it
    if (fade > 0.005) this.horizon(ctx, cx, cy, fade);

    // vignette — the edges of vision fall into darkness
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) / 2);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, `rgba(0,0,4,${(0.55 * fade).toFixed(3)})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    if (sk) this.sunrise(ctx, W, H, sk, 'cover');   // finally covers the last stars too
  }
}
