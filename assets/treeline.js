// The forest around the field: a distant, unbroken wall of conifers along the horizon of the night sky.
//
// The ring is painted once into a panorama (azimuth across, altitude up), cut into 30° tiles that are only
// drawn when first looked at. sky.js wraps the tiles onto the horizon in thin vertical strips.
//
// It is a far treeline and nothing else: small spires of fir and spruce standing shoulder to shoulder on
// rolling ground, two rows deep, solid below the crowns so no sky shows between the trunks. Only the tips
// are ragged. It stays within a few degrees of the horizon, so nothing in the sky is hidden.

const D = Math.PI / 180;
export const PXD = 20;                 // panorama pixels per degree
export const TILE = 30;                // degrees of azimuth per tile
export const ALT0 = -1, ALT1 = 8;      // altitudes the panorama spans (°)
export const LAP = 3;                  // each tile runs this many pixels into the next, so strips can overlap without a seam
const TW = TILE * PXD + LAP, TH = (ALT1 - ALT0) * PXD;
const BACK = '#0a0c19', FRONT = '#05060c';

function rng(seed) {   // small seeded generator, so the forest is the same every visit
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// rolling ground under the treeline (° of altitude at azimuth az°); whole-number frequencies, so it joins up at 360°
const hill = (az) => 1.2 + 0.6 * Math.sin(az * D * 2 + 1) + 0.35 * Math.sin(az * D * 5 + 2) + 0.15 * Math.sin(az * D * 13);

function plant() {
  const r = rng(20240214), trees = [];
  for (const row of [0, 1]) {            // 0 = back row (a little taller and paler), 1 = front row
    for (let az = 0; az < 360; az += 0.16 + r() * 0.26) {
      const h = (row ? 1.3 : 1.7) + r() * r() * 2.4;       // mostly even, with the odd taller tree
      trees.push({ row, az, h, w: h * (0.38 + r() * 0.22), droop: 0.3 + r() * 0.3, seed: (r() * 1e9) | 0 });
    }
  }
  return trees;
}

// One small conifer: a tapering trunk with drooping branch wedges down both sides, closer together near the top.
function conifer(g, r, x, y0, H, W, droop) {
  const lean = (r() - 0.5) * 0.06 * H, topX = x + lean;
  g.beginPath(); g.moveTo(x - 0.8, y0); g.lineTo(topX, y0 - H); g.lineTo(x + 0.8, y0); g.closePath(); g.fill();
  for (let t = 0.03; t < 1;) {
    const y = y0 - H + t * H, cx = topX + (x - topX) * t, env = Math.pow(t, 0.7);
    for (const side of [-1, 1]) {
      const len = Math.max(0.8, W / 2 * env * (0.55 + 0.6 * r())), dy = len * droop * (0.5 + r());
      g.beginPath();
      g.moveTo(cx, y - 0.6);
      g.lineTo(cx + side * len, y + dy);
      g.lineTo(cx + side * len * 0.5, y + dy * 0.7 + 1 + r() * 1.5);
      g.lineTo(cx, y + 2 + r());
      g.closePath(); g.fill();
    }
    t += (0.03 + 0.05 * r()) * (0.6 + t);
  }
}

export class Treeline {
  constructor() { this.trees = plant(); this.tiles = []; }

  // The panorama tile covering azimuths [i·30°, (i+1)·30°): painted on first use, then kept.
  tile(i) {
    if (this.tiles[i]) return this.tiles[i];
    const c = document.createElement('canvas');
    c.width = TW; c.height = TH;
    const g = c.getContext('2d'), a0 = i * TILE;
    const X = (az) => (az - a0) * PXD, Y = (alt) => (ALT1 - alt) * PXD;
    [BACK, FRONT].forEach((colour, row) => {
      g.fillStyle = colour;
      // solid from the ground up to where the crowns begin: no sky between the trunks
      const body = row ? 0.55 : 0.95;
      g.beginPath(); g.moveTo(-2, TH);
      for (let a = a0 - 1; a <= a0 + TILE + 1; a += 0.2) g.lineTo(X(a), Y(hill(a) + body));
      g.lineTo(TW + 2, TH); g.closePath(); g.fill();
      for (const t of this.trees) {
        if (t.row !== row) continue;
        for (const turn of [-360, 0, 360]) {     // trees near 0°/360° reach across the seam
          const az = t.az + turn;
          if (az > a0 - 3 && az < a0 + TILE + 3) conifer(g, rng(t.seed), X(az), Y(hill(az) + (row ? -0.25 : 0.2)), t.h * PXD, t.w * PXD, t.droop);
        }
      }
    });
    return (this.tiles[i] = c);
  }
}
