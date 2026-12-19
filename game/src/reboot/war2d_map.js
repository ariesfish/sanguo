// Pure-2D 32x19 battlefield terrain baker, material loader, unit token/sprite renderer,
// 2-tile Manhattan synergy connectors, shortest-path arrow, weather particles, and pan/zoom stage.
// Imports ONLY pure reboot modules & i18n: zero three.js, zero WebGL, zero classic modules, zero CJK.
import { t } from '../core/i18n.js';
import {
  FIELD_W,
  FIELD_H,
  TERRAIN,
  getAliveUnits,
  getUnitAt,
} from '../core/reboot/field.js';
import { troopCap } from '../core/reboot/office.js';
import {
  officerName,
  officerPortraitUrl,
  relationName,
} from './ui/dom.js';

const WARGROUND_DIR = 'assets/ai/warground/';
const SPRITE_DIR = 'assets/ai/sprites/';
const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DEFAULT_PX = 56;
const MASK_RES = 10;

const MATERIAL_SPAN = {
  grass: 5,
  'grass-spring': 5,
  'grass-autumn': 5,
  snow: 5,
  dirt: 4.5,
  sand: 5,
  hilltop: 3.5,
  'forest-floor': 4,
  paving: 3,
  bank: 3,
  water: 4.5,
};

const SIDE_STYLE = {
  att: { primary: '#2f5cc4', rim: '#9cc2ff', dark: '#142654' },
  def: { primary: '#b8322c', rim: '#ffb0a0', dark: '#4a120f' },
};

const ARMY_BADGE_STYLE = {
  plain: { bg: 'rgba(88, 56, 16, 0.92)', border: '#e8c06e', text: '#fff3cf' },
  mountain: { bg: 'rgba(30, 68, 38, 0.92)', border: '#8ad692', text: '#e6ffe8' },
  water: { bg: 'rgba(18, 64, 92, 0.92)', border: '#7fd4ff', text: '#e4f7ff' },
};

const COMPOUND_SURNAME_PREFIXES = new Set([
  'xiahou', 'sima', 'gongsun', 'zhuge', 'taishi', 'huangfu', 'chunyu',
]);

function extractOfficerSurname(off, fallbackKey, compact = false) {
  const full = String(officerName(off ?? fallbackKey) ?? '').trim();
  if (!full) return '?';
  if (/^[A-Za-z]/.test(full)) {
    const word = full.split(/\s+/)[0] || full;
    return word.slice(0, compact ? 2 : 3);
  }
  const chars = [...full];
  const prefix = String(off?.key ?? fallbackKey ?? '').split('_')[0];
  if (!compact && chars.length >= 3 && COMPOUND_SURNAME_PREFIXES.has(prefix)) {
    return chars.slice(0, 2).join('');
  }
  return chars[0] ?? '?';
}

function traceRoundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  if (rr <= 0.5 || typeof ctx.arcTo !== 'function') {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

const SYNERGY_COLORS = {
  sworn: '#ffd466',
  lord_vassal: '#78e0b0',
  mentor: '#7cd0ff',
  comrade: '#d8b46a',
  rival: '#ff5d4d',
};

const WIND_VEC = {
  N: { dx: 0, dy: 1 },
  S: { dx: 0, dy: -1 },
  E: { dx: -1, dy: 0 },
  W: { dx: 1, dy: 0 },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function makeRng(seed = 189) {
  let s = (Number(seed) >>> 0) || 189;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let u = Math.imul(s ^ (s >>> 15), 1 | s);
    u = (u + Math.imul(u ^ (u >>> 7), 61 | u)) ^ u;
    return ((u ^ (u >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iy, seed = 1) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Smooth 2D value noise (zero external diorama dependency).
function vnoise(x, y, seed = 1) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function resolveSeasonVisual(season = 'spring', weather = 'clear') {
  const s = String(season ?? 'spring').toLowerCase();
  const snowLevel = weather === 'snow' ? 0.62 : (s === 'winter' ? 0.44 : 0);
  if (s === 'spring') {
    return { key: 'spring', grass: 'grass-spring', mix: ['grass', 0.35], trees: 'trees-spring', snow: snowLevel };
  }
  if (s === 'autumn') {
    return { key: 'autumn', grass: 'grass-autumn', mix: ['grass', 0.32], trees: 'trees-autumn', snow: snowLevel };
  }
  if (s === 'winter') {
    return { key: 'winter', grass: 'grass-autumn', mix: null, trees: 'trees-winter', snow: Math.max(0.45, snowLevel) };
  }
  return { key: 'summer', grass: 'grass', mix: null, trees: 'trees', snow: snowLevel };
}

function makeCanvas(w, h, doc = globalThis.document, opts = undefined) {
  const c = doc.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = opts ? c.getContext('2d', opts) : c.getContext('2d');
  return [c, ctx];
}

function loadOptionalImage(src, win) {
  if (!win || typeof win.Image !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new win.Image();
    img.decoding = 'async';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function loadOptionalJson(url, fetchJson, win) {
  if (typeof fetchJson === 'function') {
    return Promise.resolve().then(() => fetchJson(url)).catch(() => null);
  }
  if (typeof win?.fetch === 'function') {
    return win.fetch(url, { cache: 'force-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return Promise.resolve(null);
}

const materialCache = new Map();

export function loadWarMaterials(season = 'spring', weather = 'clear', { win = globalThis.window, fetchJson = null, proceduralOnly = false } = {}) {
  const sv = resolveSeasonVisual(season, weather);
  const cacheKey = `${sv.grass}|${sv.mix?.[0] ?? ''}|${sv.trees}|${sv.snow > 0 ? 's' : 'n'}|${proceduralOnly ? 'p' : 'r'}`;
  if (materialCache.has(cacheKey)) return materialCache.get(cacheKey);

  if (proceduralOnly || typeof win?.Image !== 'function') {
    const empty = Promise.resolve({ ready: false, sv, img: {}, atlas: null, sheet: null, sprites: {} });
    materialCache.set(cacheKey, empty);
    return empty;
  }

  const baseMats = [
    'dirt', 'sand', 'hilltop', 'forest-floor', 'paving',
    'bank', 'water', 'cliff', 'snow', 'castle', 'village',
    sv.grass, sv.mix?.[0],
  ].filter(Boolean);
  const matNames = [...new Set(baseMats)];
  const spriteNames = [
    'attacker-general', 'attacker-cavalry', 'attacker-hillman', 'attacker-soldier',
    'defender-general', 'defender-cavalry', 'defender-hillman', 'defender-soldier',
  ];

  const promise = Promise.all([
    Promise.all(matNames.map((n) => loadOptionalImage(`${WARGROUND_DIR}${n}.webp`, win))),
    loadOptionalImage(`${WARGROUND_DIR}${sv.trees}.webp`, win),
    loadOptionalJson(`${WARGROUND_DIR}${sv.trees}.json`, fetchJson, win),
    Promise.all(spriteNames.map((n) => loadOptionalImage(`${SPRITE_DIR}${n}.png`, win))),
  ]).then(([matImgs, atlas, sheet, spriteImgs]) => {
    const img = {};
    matNames.forEach((n, idx) => {
      if (matImgs[idx]) img[n] = matImgs[idx];
    });
    const sprites = {};
    spriteNames.forEach((n, idx) => {
      if (spriteImgs[idx]) sprites[n] = spriteImgs[idx];
    });
    const hasTextures = Boolean(img[sv.grass] && img.water && img.sand && img.hilltop);
    return { ready: hasTextures, sv, img, atlas, sheet, sprites };
  }).catch(() => ({ ready: false, sv, img: {}, atlas: null, sheet: null, sprites: {} }));

  materialCache.set(cacheKey, promise);
  return promise;
}

function paintProceduralTile(g, tile, x, y, px, sv, isPass, gate, rand) {
  const X = x * px;
  const Y = y * px;
  const seasonalPlain = sv.key === 'autumn'
    ? ['#9f8b4d', '#8b7740']
    : sv.key === 'winter'
      ? ['#97a19e', '#7f8988']
      : sv.key === 'spring'
        ? ['#6e9649', '#5a803b']
        : ['#5e8a42', '#4c7534'];

  if (tile === TERRAIN.sand) {
    g.fillStyle = '#c8ab72';
    g.fillRect(X, Y, px, px);
    g.fillStyle = 'rgba(130, 98, 48, 0.22)';
    for (let i = 0; i < 6; i++) {
      g.fillRect(X + rand() * (px - 4), Y + rand() * (px - 4), 2.5, 2.5);
    }
  } else if (tile === TERRAIN.river) {
    const grad = g.createLinearGradient(X, Y, X, Y + px);
    grad.addColorStop(0, '#2c6882');
    grad.addColorStop(1, '#204e64');
    g.fillStyle = grad;
    g.fillRect(X, Y, px, px);
    g.strokeStyle = 'rgba(195, 232, 245, 0.28)';
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(X + px * 0.18, Y + px * 0.36);
    g.quadraticCurveTo(X + px * 0.45, Y + px * 0.29, X + px * 0.78, Y + px * 0.39);
    g.moveTo(X + px * 0.22, Y + px * 0.72);
    g.quadraticCurveTo(X + px * 0.56, Y + px * 0.78, X + px * 0.84, Y + px * 0.68);
    g.stroke();
  } else if (tile === TERRAIN.mountain) {
    g.fillStyle = sv.key === 'winter' ? '#8c9092' : '#655c50';
    g.fillRect(X, Y, px, px);
    g.fillStyle = sv.key === 'winter' ? '#5e6268' : '#4a4035';
    g.beginPath();
    g.moveTo(X + px * 0.08, Y + px * 0.86);
    g.lineTo(X + px * 0.5, Y + px * 0.16);
    g.lineTo(X + px * 0.92, Y + px * 0.86);
    g.closePath();
    g.fill();
    g.fillStyle = sv.key === 'winter' ? 'rgba(235, 242, 248, 0.65)' : 'rgba(218, 198, 158, 0.34)';
    g.beginPath();
    g.moveTo(X + px * 0.5, Y + px * 0.16);
    g.lineTo(X + px * 0.26, Y + px * 0.58);
    g.lineTo(X + px * 0.52, Y + px * 0.52);
    g.closePath();
    g.fill();
  } else if (tile === TERRAIN.forest) {
    g.fillStyle = sv.key === 'autumn' ? '#6d5e32' : '#3a5d2e';
    g.fillRect(X, Y, px, px);
    const canopy = sv.key === 'autumn' ? '#b86828' : sv.key === 'spring' ? '#528e3c' : '#2f6a2e';
    const crownHi = sv.key === 'autumn' ? '#dca040' : '#7cb856';
    for (const [ox, oy, r] of [[0.3, 0.36, 0.2], [0.68, 0.38, 0.19], [0.48, 0.66, 0.21]]) {
      g.fillStyle = 'rgba(10, 14, 6, 0.32)';
      g.beginPath();
      g.arc(X + ox * px + 2, Y + oy * px + 2, r * px, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = canopy;
      g.beginPath();
      g.arc(X + ox * px, Y + oy * px, r * px, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = crownHi;
      g.beginPath();
      g.arc(X + (ox - 0.05) * px, Y + (oy - 0.05) * px, r * px * 0.5, 0, Math.PI * 2);
      g.fill();
    }
  } else if (tile === TERRAIN.castle) {
    g.fillStyle = '#9a8e7a';
    g.fillRect(X, Y, px, px);
    g.fillStyle = isPass ? '#5e4c36' : '#585046';
    g.fillRect(X + px * 0.14, Y + px * 0.22, px * 0.72, px * 0.62);
    g.strokeStyle = '#e0bf78';
    g.lineWidth = 1.6;
    g.strokeRect(X + px * 0.14, Y + px * 0.22, px * 0.72, px * 0.62);
    g.fillStyle = isPass ? '#b48b48' : '#8b4534';
    g.fillRect(X + px * 0.24, Y + px * 0.12, px * 0.52, px * 0.22);
    if (gate && isPass) {
      g.fillStyle = '#221810';
      g.fillRect(X + px * 0.38, Y + px * 0.52, px * 0.24, px * 0.32);
    }
  } else {
    g.fillStyle = seasonalPlain[(x + y) % 2];
    g.fillRect(X, Y, px, px);
    if (rand() < 0.45) {
      g.fillStyle = 'rgba(255, 244, 195, 0.08)';
      g.fillRect(X + rand() * (px - 8), Y + rand() * (px - 8), 5, 5);
    }
  }

  if (sv.snow > 0 && tile !== TERRAIN.river && rand() < sv.snow * 0.7) {
    g.fillStyle = 'rgba(238, 244, 250, 0.24)';
    g.fillRect(X, Y, px, px);
  }
}

function drawPassChokepointAccents(g, field, px) {
  if (!field?.isPass || !field?.map?.castle) return;
  const cx = (field.map.castle.x + 0.5) * px;
  const cy = (field.map.castle.y + 0.5) * px;
  g.save();
  g.strokeStyle = 'rgba(224, 184, 102, 0.92)';
  g.fillStyle = 'rgba(26, 18, 12, 0.75)';
  g.lineWidth = 2;
  const rw = px * 0.94;
  const rh = px * 0.94;
  g.strokeRect(cx - rw * 0.5, cy - rh * 0.5, rw, rh);
  // Battlement crenels along upper rampart
  g.fillStyle = '#d8b46a';
  const cw = px * 0.14;
  for (let i = -2; i <= 2; i++) {
    g.fillRect(cx + i * cw * 1.4 - cw * 0.5, cy - rh * 0.52, cw, px * 0.08);
  }
  g.restore();
}

function drawVillageIconFallback(g, vx, vy, px) {
  const X = vx * px;
  const Y = vy * px;
  g.save();
  g.fillStyle = 'rgba(10, 10, 4, 0.35)';
  g.beginPath();
  g.ellipse(X + px * 0.54, Y + px * 0.78, px * 0.36, px * 0.14, 0, 0, Math.PI * 2);
  g.fill();
  // Cottage roof
  g.fillStyle = '#7b5230';
  g.beginPath();
  g.moveTo(X + px * 0.2, Y + px * 0.48);
  g.lineTo(X + px * 0.5, Y + px * 0.24);
  g.lineTo(X + px * 0.8, Y + px * 0.48);
  g.closePath();
  g.fill();
  g.strokeStyle = '#d8b46a';
  g.lineWidth = 1.2;
  g.stroke();
  g.fillStyle = '#dfd0b0';
  g.fillRect(X + px * 0.28, Y + px * 0.48, px * 0.44, px * 0.28);
  g.restore();
}

export function bakeFieldBoard(field, materials, { px = DEFAULT_PX, doc = globalThis.document } = {}) {
  const W = FIELD_W;
  const H = FIELD_H;
  const pw = W * px;
  const ph = H * px;
  const [canvas, g] = makeCanvas(pw, ph, doc);
  const grid = field.map.grid;
  const villages = field.map.villages ?? [];
  const castle = field.map.castle;
  const sv = materials?.sv ?? resolveSeasonVisual(field.season, field.weather);
  const seed = (field.cityId ?? 1) * 97 + 13;

  const clampX = (x) => clamp(x, 0, W - 1);
  const clampY = (y) => clamp(y, 0, H - 1);
  const terrAt = (x, y) => grid[clampY(y)][clampX(x)];
  const kindNames = ['forest', 'sand', 'plain', 'river', 'mountain', 'castle'];
  const kindAt = (x, y) => kindNames[terrAt(x, y)] ?? 'plain';

  // If painted warground materials are not available yet, paint clean procedural tiles.
  if (!materials?.ready) {
    const rand = makeRng(seed);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        paintProceduralTile(g, grid[y][x], x, y, px, sv, field.isPass, castle, rand);
      }
    }
    // Draw subtle grid lines
    g.strokeStyle = 'rgba(20, 16, 10, 0.24)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 1; x < W; x++) {
      g.moveTo(x * px + 0.5, 0);
      g.lineTo(x * px + 0.5, ph);
    }
    for (let y = 1; y < H; y++) {
      g.moveTo(0, y * px + 0.5);
      g.lineTo(pw, y * px + 0.5);
    }
    g.stroke();

    drawPassChokepointAccents(g, field, px);
    for (const v of villages) drawVillageIconFallback(g, v.x, v.y, px);
    return canvas;
  }

  // Painted HD-2D material composition using warground swatches
  const M = MASK_RES;
  const mw = W * M;
  const mh = H * M;
  const [tmp, tctx] = makeCanvas(pw, ph, doc);
  const [low, lctx] = makeCanvas(W, H, doc);

  const noiseGrid = new Float32Array(mw * mh);
  for (let j = 0; j < mh; j++) {
    for (let i = 0; i < mw; i++) {
      const nx = i / M;
      const ny = j / M;
      noiseGrid[j * mw + i] = vnoise(nx * 1.3, ny * 1.3, seed) * 0.62 + vnoise(nx * 3.7, ny * 3.7, seed + 5) * 0.38;
    }
  }

  const pattern = (name, shift = 0, ctx = g) => {
    const im = materials.img[name];
    if (!im) return '#587840';
    const pat = ctx.createPattern(im, 'repeat');
    const span = MATERIAL_SPAN[name] ?? 5;
    const k = (span * px) / im.width;
    if (typeof pat?.setTransform === 'function' && typeof DOMMatrix === 'function') {
      pat.setTransform(new DOMMatrix([k, 0, 0, k, (shift * 157) % (span * px), (shift * 97) % (span * px)]));
    }
    return pat;
  };

  const makeMask = (coverFn, { edge = 0.32, cut = 0.5, alpha = 1 } = {}) => {
    const img = lctx.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        img.data[(y * W + x) * 4 + 3] = Math.round(255 * clamp(coverFn(x, y), 0, 1));
      }
    }
    lctx.putImageData(img, 0, 0);
    const [mid, mctx] = makeCanvas(mw, mh, doc, { willReadFrequently: true });
    mctx.imageSmoothingEnabled = true;
    mctx.imageSmoothingQuality = 'high';
    mctx.drawImage(low, 0, 0, mw, mh);
    const d = mctx.getImageData(0, 0, mw, mh);
    const a = d.data;
    let any = false;
    for (let i = 0; i < mw * mh; i++) {
      const v = a[i * 4 + 3] / 255 + (noiseGrid[i] - 0.5) * edge;
      const k = clamp((v - cut) / 0.05 + 0.5, 0, 1);
      a[i * 4 + 3] = k * 255 * alpha;
      if (k > 0) any = true;
    }
    mctx.putImageData(d, 0, 0);
    return any ? mid : null;
  };

  const layMask = (what, mid, { filter = 'none', shift = 0, dx = 0, dy = 0, op = 'source-over' } = {}) => {
    if (!mid) return;
    tctx.globalCompositeOperation = 'source-over';
    tctx.clearRect(0, 0, pw, ph);
    if (typeof what === 'function') {
      what(tctx);
    } else {
      tctx.fillStyle = typeof what === 'string' && materials.img[what] ? pattern(what, shift, tctx) : what;
      tctx.fillRect(0, 0, pw, ph);
    }
    tctx.globalCompositeOperation = 'destination-in';
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(mid, dx, dy, pw, ph);
    g.globalCompositeOperation = op;
    g.filter = filter;
    g.drawImage(tmp, 0, 0);
    g.filter = 'none';
    g.globalCompositeOperation = 'source-over';
  };

  const lay = (name, coverFn, opts = {}) => layMask(name, makeMask(coverFn, opts), opts);
  const band = (mid, dx, dy) => {
    const [c, cx] = makeCanvas(mid.width, mid.height, doc);
    cx.drawImage(mid, 0, 0);
    cx.globalCompositeOperation = 'destination-out';
    cx.drawImage(mid, dx * M, dy * M);
    return c;
  };
  const shifted = (mid, dx, dy) => {
    const [c, cx] = makeCanvas(mid.width, mid.height, doc);
    cx.drawImage(mid, dx * M, dy * M);
    cx.globalCompositeOperation = 'destination-out';
    cx.drawImage(mid, 0, 0);
    return c;
  };

  const towns = [
    ...(castle ? [[castle.x, castle.y, 1]] : []),
    ...villages.map((v) => [v.x, v.y, 0.7]),
  ];
  const nearTown = (x, y) => Math.max(0, ...towns.map(([tx, ty, weight]) => weight * Math.max(0, 1 - Math.hypot(x - tx, y - ty) / 2.4)));
  const isKind = (...ks) => (x, y) => (ks.includes(kindAt(x, y)) ? 1 : 0);

  // Base seasonal grass + second shifted pass + dirt near settlements + sand/forest/hill/river/castle
  g.fillStyle = pattern(sv.grass);
  g.fillRect(0, 0, pw, ph);
  lay(sv.grass, () => 0.5, { edge: 0.9, shift: 1 });
  if (sv.mix) lay(sv.mix[0], () => sv.mix[1] + 0.12, { edge: 1.1, shift: 2 });
  lay('dirt', (x, y) => (kindAt(x, y) === 'plain' ? 0.12 + 0.5 * nearTown(x, y) : 0), { edge: 1.2 });
  lay('sand', isKind('sand'));
  lay('forest-floor', isKind('forest'), { cut: 0.55 });
  lay('hilltop', isKind('mountain'), { cut: 0.45, edge: 0.25, filter: 'saturate(0.6) brightness(0.88) contrast(1.08)' });
  lay('bank', isKind('river'), { cut: 0.36, edge: 0.3 });
  lay('water', isKind('river'), { cut: 0.52, edge: 0.3 });
  lay('paving', isKind('castle'), { edge: 0.06, cut: 0.5 });
  if (sv.snow > 0) {
    lay('snow', (x, y) => (kindAt(x, y) === 'river' ? 0 : sv.snow + (kindAt(x, y) === 'mountain' ? 0.15 : kindAt(x, y) === 'forest' ? -0.1 : 0)), { edge: 1.0, cut: 0.5 });
  }

  // Water bank shadow + earth rim + shore foam
  const waterMask = makeMask((x, y) => (terrAt(x, y) === TERRAIN.river ? 1 : 0), { cut: 0.52, edge: 0.3 });
  if (waterMask) {
    layMask('rgba(0, 18, 30, 0.38)', band(waterMask, 0, 0.26));
    layMask((ctx) => {
      ctx.fillStyle = pattern('bank', 3, ctx);
      ctx.fillRect(0, 0, pw, ph);
      ctx.fillStyle = 'rgba(40, 28, 16, 0.45)';
      ctx.fillRect(0, 0, pw, ph);
    }, band(waterMask, 0, 0.11));
    layMask('rgba(220, 236, 230, 0.30)', band(waterMask, 0, -0.05));
  }

  // Faint grid lines over non-water terrain
  g.lineWidth = Math.max(1, px / 48);
  for (const [col, off] of [['rgba(18, 22, 8, 0.28)', 0], ['rgba(255, 240, 190, 0.08)', g.lineWidth]]) {
    g.strokeStyle = col;
    g.beginPath();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (grid[y][x] === TERRAIN.river) continue;
        const X = x * px + off;
        const Y = y * px + off;
        if (x + 1 < W && grid[y][x + 1] !== TERRAIN.river) {
          g.moveTo(X + px, Y);
          g.lineTo(X + px, Y + px);
        }
        if (y + 1 < H && grid[y + 1][x] !== TERRAIN.river) {
          g.moveTo(X, Y + px);
          g.lineTo(X + px, Y + px);
        }
      }
    }
    g.stroke();
  }

  // Multi-tier rock mesas using cliff.webp column projection
  if (materials.img.cliff) {
    const hillD = new Map();
    const open = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (grid[y][x] === TERRAIN.mountain && DIRS4.some(([dx, dy]) => grid[y + dy]?.[x + dx] != null && grid[y + dy][x + dx] !== TERRAIN.mountain)) {
          hillD.set(`${x},${y}`, 1);
          open.push([x, y]);
        }
      }
    }
    for (let i = 0; i < open.length; i++) {
      const [x, y] = open[i];
      const d = hillD.get(`${x},${y}`);
      for (const [dx, dy] of DIRS4) {
        const k = `${x + dx},${y + dy}`;
        if (grid[y + dy]?.[x + dx] === TERRAIN.mountain && !hillD.has(k)) {
          hillD.set(k, d + 1);
          open.push([x + dx, y + dy]);
        }
      }
    }
    const cliff = materials.img.cliff;
    const renderTier = (minD, face) => {
      const m = makeMask((x, y) => (terrAt(x, y) === TERRAIN.mountain && (hillD.get(`${clampX(x)},${clampY(y)}`) ?? 9) >= minD ? 1 : 0), {
        cut: minD > 1 ? 0.55 : 0.45,
        edge: 0.25,
      });
      if (!m) return;
      layMask(minD > 1 ? 'rgba(255, 240, 200, 0.06)' : 'rgba(255, 236, 190, 0.08)', m);
      layMask('rgba(10, 12, 4, 0.48)', shifted(m, 0.16, face * 0.5), { filter: 'blur(2px)' });

      const f = band(m, 0, -face);
      const [, fx] = makeCanvas(pw, ph, doc, { willReadFrequently: true });
      fx.imageSmoothingEnabled = true;
      fx.drawImage(f, 0, 0, pw, ph);
      const alphaData = fx.getImageData(0, 0, pw, ph).data;
      const cw = cliff.width;
      const ch = cliff.height;
      const scaleK = (ch / (face * px)) * 0.9;
      g.imageSmoothingEnabled = true;
      for (let x = 0; x < pw; x++) {
        let y = 0;
        while (y < ph) {
          while (y < ph && alphaData[(y * pw + x) * 4 + 3] < 128) y++;
          const y0 = y;
          while (y < ph && alphaData[(y * pw + x) * 4 + 3] >= 128) y++;
          if (y > y0) g.drawImage(cliff, Math.floor((x * scaleK) % cw), 0, 1, ch, x, y0, 1, y - y0);
        }
      }
      layMask('rgba(255, 236, 180, 0.28)', band(m, 0, 0.05));
      layMask('rgba(0, 0, 0, 0.22)', band(m, -0.06, 0));
    };
    renderTier(1, 0.54);
    renderTier(3, 0.34);
  }

  // Woods & scattered lone trees from sprite sheet atlas
  if (materials.atlas && materials.sheet?.rects?.length) {
    const r = makeRng(seed * 3 + 7);
    const j = (k) => (r() - 0.5) * k;
    const trees = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (grid[y][x] === TERRAIN.forest) {
          const ahead = castle && Math.abs(x - castle.x) <= 1 && y > castle.y && y <= castle.y + 1;
          if (ahead) {
            trees.push({ x: x + 0.5 + j(0.2), y: y + 0.8, size: 0.75 });
            continue;
          }
          for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            trees.push({
              x: x + 0.5 + a * 0.24 + j(0.14),
              y: y + 0.55 + b * 0.24 + j(0.12),
              size: 0.92 + r() * 0.26,
              pine: r() < 0.14,
            });
          }
        } else if (grid[y][x] === TERRAIN.plain && nearTown(x, y) === 0 && r() < 0.024) {
          trees.push({ x: x + 0.5 + j(0.35), y: y + 0.8, size: 0.72 + r() * 0.18 });
        }
      }
    }
    trees.sort((a, b) => a.y - b.y);
    const { rects } = materials.sheet;
    const broad = rects.filter((q) => q[4] === 'broad');
    const pines = rects.filter((q) => q[4] === 'pine');
    const bloom = rects.filter((q) => q[4] === 'bloom');
    const refPool = broad.length ? broad : rects;
    const refW = Math.max(1, ...refPool.concat(bloom).map((q) => q[2]));

    g.fillStyle = 'rgba(8, 14, 4, 0.32)';
    for (const tr of trees) {
      const pool = (tr.pine && pines.length) ? pines : (bloom.length && r() < 0.1) ? bloom : refPool;
      tr.rect = pool[Math.floor(r() * pool.length)];
      tr.flip = r() < 0.5;
      g.beginPath();
      g.ellipse((tr.x + 0.1) * px, (tr.y - 0.02) * px, tr.size * 0.44 * px, tr.size * 0.22 * px, 0, 0, Math.PI * 2);
      g.fill();
    }
    for (const tr of trees) {
      if (!tr.rect) continue;
      const [sx, sy, sw, sh] = tr.rect;
      const w = (tr.size * sw / refW) * px;
      const h = w * sh / sw;
      g.save();
      g.translate(tr.x * px, tr.y * px);
      if (tr.flip) g.scale(-1, 1);
      g.drawImage(materials.atlas, sx, sy, sw, sh, -w / 2, -h, w, h);
      g.restore();
    }
  }

  // Painted castle / gatehouse and villages
  const drawProp = (im, cx, cy, wide, footDown) => {
    const w = wide * px;
    const h = w * im.height / im.width;
    g.fillStyle = 'rgba(10, 10, 4, 0.35)';
    g.beginPath();
    g.ellipse((cx + 0.08) * px, (cy + footDown - 0.08) * px, w * 0.46, w * 0.15, 0, 0, Math.PI * 2);
    g.fill();
    g.drawImage(im, cx * px - w / 2, (cy + footDown) * px - h, w, h);
  };
  if (castle && materials.img.castle) {
    drawProp(materials.img.castle, castle.x + 0.5, castle.y + 0.5, field.isPass ? 2.15 : 2.55, 0.72);
  }
  drawPassChokepointAccents(g, field, px);
  for (const v of villages) {
    if (materials.img.village) drawProp(materials.img.village, v.x + 0.5, v.y + 0.5, 1.38, 0.38);
    else drawVillageIconFallback(g, v.x, v.y, px);
  }

  return canvas;
}

export function createWar2dBoard({
  stageEl,
  doc = globalThis.document,
  win = globalThis.window ?? globalThis,
  fetchJson = null,
  field,
  g: gRefFn,
  humanSide = 'att',
  proceduralOnly = false,
  callbacks = {},
} = {}) {
  const cv = doc.createElement('canvas');
  cv.setAttribute('data-war2d-canvas', 'true');
  cv.setAttribute('aria-label', t('reboot_war2d.aria_board'));
  cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:pointer;';
  stageEl.replaceChildren(cv);
  const ctx = cv.getContext('2d');

  let viewW = Math.max(320, win?.innerWidth ?? 1280);
  let viewH = Math.max(240, win?.innerHeight ?? 720);
  let dpr = clamp(win?.devicePixelRatio ?? 1, 1, 2);
  let insets = { top: 56, bottom: 112, left: 10, right: 10 };

  const camera = { zoom: 1, panX: 0, panY: 0 };
  let box = { x: 0, y: 0, w: FIELD_W * 32, h: FIELD_H * 32, cw: 32, ch: 32 };
  let destroyed = false;
  let rafId = null;
  let timeSec = 0;
  let lastFrameTs = 0;
  let terrainPeekAlpha = 0;
  let hoveredCell = null;

  let uiState = {
    selectedUnitId: null,
    mode: 'move',
    unitStyle: 'token', // 'token' | 'sprite'
    reachable: null, // { dist, prev }
    attackTargets: [],
    stratTargets: [],
    stratSplash: [],
    synergyLinks: [],
    terrainPeek: false,
  };

  const fxPopups = [];
  const plateRects = [];
  const plateShift = new Map();
  const faceCache = new Map();

  function getUnitFaceImg(off) {
    if (!off || proceduralOnly) return null;
    const key = off.id ?? off.key ?? officerName(off);
    if (!key) return null;
    if (faceCache.has(key)) {
      const entry = faceCache.get(key);
      return entry && entry.naturalWidth > 0 ? entry : null;
    }
    const url = officerPortraitUrl(off, 'face');
    faceCache.set(key, null);
    if (!url) return null;
    loadOptionalImage(url, win).then((img) => {
      if (!destroyed && img) faceCache.set(key, img);
    });
    return null;
  }

  function prewarmUnitFaces() {
    const gGame = typeof gRefFn === 'function' ? gRefFn() : gRefFn;
    for (const u of getAliveUnits(field)) {
      const off = gGame?.officers?.find((x) => x.id === u.officerId) ?? null;
      if (off) getUnitFaceImg(off);
    }
  }
  let materials = { ready: false, sv: resolveSeasonVisual(field.season, field.weather), img: {}, atlas: null, sheet: null, sprites: {} };
  let boardCanvas = bakeFieldBoard(field, materials, { px: DEFAULT_PX, doc });
  let matKey = `${field.season}|${field.weather}`;

  const drift = {
    rain: Array.from({ length: 180 }, (_, i) => ({ x: hash2(i, 1, 11), y: hash2(i, 2, 11), z: 0.55 + hash2(i, 3, 11) * 0.45 })),
    snow: Array.from({ length: 130 }, (_, i) => ({ x: hash2(i, 1, 23), y: hash2(i, 2, 23), z: 0.5 + hash2(i, 3, 23) * 0.5, p: hash2(i, 4, 23) * 20 })),
    wind: Array.from({ length: 80 }, (_, i) => ({ x: hash2(i, 1, 37), y: hash2(i, 2, 37), z: 0.6 + hash2(i, 3, 37) * 0.5 })),
  };

  function reloadMaterialsIfNeeded() {
    const nextKey = `${field.season}|${field.weather}`;
    if (nextKey === matKey && materials.img) return;
    matKey = nextKey;
    loadWarMaterials(field.season, field.weather, { win, fetchJson, proceduralOnly }).then((loaded) => {
      if (destroyed) return;
      materials = loaded;
      boardCanvas = bakeFieldBoard(field, materials, { px: DEFAULT_PX, doc });
    });
  }

  // Kick initial async load
  loadWarMaterials(field.season, field.weather, { win, fetchJson, proceduralOnly }).then((loaded) => {
    if (destroyed) return;
    materials = loaded;
    boardCanvas = bakeFieldBoard(field, materials, { px: DEFAULT_PX, doc });
  });

  function updateMetrics() {
    viewW = Math.max(320, stageEl?.clientWidth || win?.innerWidth || 1280);
    viewH = Math.max(240, stageEl?.clientHeight || win?.innerHeight || 720);
    dpr = clamp(win?.devicePixelRatio ?? 1, 1, 2);
    const targetW = Math.round(viewW * dpr);
    const targetH = Math.round(viewH * dpr);
    if (cv.width !== targetW || cv.height !== targetH) {
      cv.width = targetW;
      cv.height = targetH;
    }
    placeBoard();
  }

  function placeBoard() {
    const availW = Math.max(120, viewW - insets.left - insets.right);
    const availH = Math.max(100, viewH - insets.top - insets.bottom);
    const k0 = Math.min(availW / boardCanvas.width, availH / boardCanvas.height);
    const k = k0 * camera.zoom;
    const bw = boardCanvas.width * k;
    const bh = boardCanvas.height * k;

    const maxPanX = Math.max(0, (bw - availW) * 0.5) + 18;
    const maxPanY = Math.max(0, (bh - availH) * 0.5) + 14;
    camera.panX = clamp(camera.panX, -maxPanX, maxPanX);
    camera.panY = clamp(camera.panY, -maxPanY, maxPanY);

    const ox = insets.left + (availW - bw) * 0.5 + camera.panX;
    const oy = insets.top + (availH - bh) * 0.5 + camera.panY;
    box = { x: ox, y: oy, w: bw, h: bh, cw: bw / FIELD_W, ch: bh / FIELD_H };
  }

  function computeDefaultZoom() {
    const availW = Math.max(120, viewW - insets.left - insets.right);
    const availH = Math.max(100, viewH - insets.top - insets.bottom);
    const k0 = Math.min(availW / boardCanvas.width, availH / boardCanvas.height);
    const baseCell = (boardCanvas.width / FIELD_W) * k0;
    const isPhone = viewH <= 480 || viewW <= 900;
    const targetCell = isPhone ? 48 : 58;
    const raw = targetCell / Math.max(8, baseCell);
    return isPhone ? clamp(raw, 2.4, 3.8) : clamp(raw, 1.55, 2.25);
  }

  function fitBoard() {
    camera.zoom = 1;
    camera.panX = 0;
    camera.panY = 0;
    placeBoard();
  }

  function centerOnCell(cx, cy) {
    const availW = Math.max(120, viewW - insets.left - insets.right);
    const availH = Math.max(100, viewH - insets.top - insets.bottom);
    const targetX = insets.left + availW * 0.5;
    const targetY = insets.top + availH * 0.5;
    const curX = box.x + (cx + 0.5) * box.cw;
    const curY = box.y + (cy + 0.5) * box.ch;
    camera.panX += targetX - curX;
    camera.panY += targetY - curY;
    placeBoard();
  }

  function focusTacticalView(targetCell = null) {
    camera.zoom = computeDefaultZoom();
    let cx = targetCell?.x;
    let cy = targetCell?.y;
    if (cx == null || cy == null) {
      const units = getAliveUnits(field);
      const pSide = field.playerSide ?? 'att';
      const friendly = units.filter((u) => u.side === pSide);
      const pool = friendly.length ? friendly : units;
      if (pool.length) {
        const ax = pool.reduce((s, u) => s + u.x, 0) / pool.length;
        const ay = pool.reduce((s, u) => s + u.y, 0) / pool.length;
        const castle = field.map?.castle;
        if (castle) {
          cx = ax * 0.72 + castle.x * 0.28;
          cy = ay * 0.72 + castle.y * 0.28;
        } else {
          cx = ax;
          cy = ay;
        }
      } else {
        cx = FIELD_W * 0.5;
        cy = FIELD_H * 0.5;
      }
    }
    camera.panX = 0;
    camera.panY = 0;
    placeBoard();
    centerOnCell(cx, cy);
  }

  function panBy(dx = 0, dy = 0) {
    camera.panX += dx;
    camera.panY += dy;
    placeBoard();
  }

  function setZoom(nextZoom, clientX = viewW * 0.5, clientY = viewH * 0.5) {
    const z = clamp(Number(nextZoom) || 1, 1, 4.4);
    if (z === camera.zoom) return;
    const fx = (clientX - box.x) / Math.max(1, box.w);
    const fy = (clientY - box.y) / Math.max(1, box.h);
    camera.zoom = z;
    placeBoard();
    camera.panX += clientX - (box.x + fx * box.w);
    camera.panY += clientY - (box.y + fy * box.h);
    placeBoard();
  }

  function hitTestPlate(clientX, clientY) {
    const rect = cv.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    for (let i = plateRects.length - 1; i >= 0; i--) {
      const r = plateRects[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return r.id;
      }
    }
    return null;
  }

  function clientToCell(clientX, clientY) {
    const rect = cv.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const gx = Math.floor((x - box.x) / box.cw);
    const gy = Math.floor((y - box.y) / box.ch);
    if (gx < 0 || gy < 0 || gx >= FIELD_W || gy >= FIELD_H) return null;
    return { x: gx, y: gy };
  }

  function cellToClient(gx, gy) {
    const rect = cv.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    return {
      x: rect.left + box.x + (gx + 0.5) * box.cw,
      y: rect.top + box.y + (gy + 0.5) * box.ch,
    };
  }

  function pickSpriteForUnit(u) {
    const side = u.side === 'att' ? 'attacker' : 'defender';
    const role = u.commander ? 'general' : u.army === 'mountain' ? 'hillman' : u.army === 'plain' ? 'cavalry' : 'soldier';
    return materials.sprites[`${side}-${role}`] ?? materials.sprites[`${side}-soldier`] ?? null;
  }

  function computeHoveredPath() {
    if (uiState.mode !== 'move' || !hoveredCell || !uiState.reachable || uiState.selectedUnitId == null) return [];
    const sel = getAliveUnits(field).find((u) => u.id === uiState.selectedUnitId);
    if (!sel) return [];
    const destKey = `${hoveredCell.x},${hoveredCell.y}`;
    if (!uiState.reachable.dist?.has(destKey)) return [];
    const startKey = `${sel.x},${sel.y}`;
    if (destKey === startKey) return [];
    const steps = [];
    let cur = destKey;
    while (cur && cur !== startKey) {
      const [sx, sy] = cur.split(',').map(Number);
      steps.unshift({ x: sx, y: sy });
      cur = uiState.reachable.prev?.get(cur);
    }
    return steps.length ? [{ x: sel.x, y: sel.y }, ...steps] : [];
  }

  function drawFrame(dt) {
    if (!ctx) return;
    reloadMaterialsIfNeeded();
    timeSec += dt;
    const gGame = typeof gRefFn === 'function' ? gRefFn() : gRefFn;

    const ease = 1 - Math.exp(-dt * 14);
    terrainPeekAlpha += ((uiState.terrainPeek ? 1 : 0) - terrainPeekAlpha) * ease;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Dark warm obsidian tabletop backdrop under board
    ctx.fillStyle = '#120e09';
    ctx.fillRect(0, 0, viewW, viewH);

    const { x: ox, y: oy, w: bw, h: bh, cw: c, ch } = box;

    // Board shadow & baked 32x19 terrain + antique-gold outer frame
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 22;
    ctx.drawImage(boardCanvas, ox, oy, bw, bh);
    ctx.restore();

    ctx.strokeStyle = 'rgba(216, 180, 106, 0.58)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox - 0.5, oy - 0.5, bw + 1, bh + 1);

    const pulse = 0.85 + 0.15 * Math.sin(timeSec * 3.0);
    const sel = getAliveUnits(field).find((u) => u.id === uiState.selectedUnitId) ?? null;

    // Friendly active Ten-Sided Ambush zone (subtle dashed emerald outline, Chebyshev <= 2)
    const ownAmb = field.ambushes?.[humanSide];
    if (ownAmb) {
      const r = ownAmb.radius ?? 2;
      const ax0 = clamp(ownAmb.x - r, 0, FIELD_W - 1);
      const ax1 = clamp(ownAmb.x + r, 0, FIELD_W - 1);
      const ay0 = clamp(ownAmb.y - r, 0, FIELD_H - 1);
      const ay1 = clamp(ownAmb.y + r, 0, FIELD_H - 1);
      ctx.save();
      ctx.fillStyle = 'rgba(65, 196, 128, 0.10)';
      ctx.fillRect(ox + ax0 * c, oy + ay0 * ch, (ax1 - ax0 + 1) * c, (ay1 - ay0 + 1) * ch);
      ctx.strokeStyle = 'rgba(110, 232, 165, 0.82)';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.6;
      ctx.strokeRect(ox + ax0 * c, oy + ay0 * ch, (ax1 - ax0 + 1) * c, (ay1 - ay0 + 1) * ch);
      ctx.restore();
    }

    // Move reach region (only when human side has turn and selected unit belongs to human)
    const castle = field.map.castle;
    if (uiState.mode === 'move' && sel && sel.side === humanSide && field.turn === humanSide && uiState.reachable?.dist) {
      const reachKeys = uiState.reachable.dist;
      const inReach = (x, y) => reachKeys.has(`${x},${y}`);
      for (const k of reachKeys.keys()) {
        const [rx, ry] = k.split(',').map(Number);
        const X = ox + rx * c;
        const Y = oy + ry * ch;
        const isCastleGoal = humanSide === 'att' && castle && rx === castle.x && ry === castle.y;
        ctx.fillStyle = isCastleGoal ? 'rgba(255, 130, 48, 0.34)' : 'rgba(255, 184, 36, 0.15)';
        ctx.fillRect(X, Y, c, ch);
        ctx.strokeStyle = 'rgba(255, 224, 140, 0.25)';
        ctx.lineWidth = 1;
        ctx.strokeRect(X + 0.5, Y + 0.5, c - 1, ch - 1);
        if (isCastleGoal) {
          ctx.strokeStyle = 'rgba(255, 168, 72, 0.96)';
          ctx.lineWidth = 2.4;
          ctx.strokeRect(X + 4, Y + 4, c - 8, ch - 8);
        }
      }
      // Crisp bright outer contour
      for (const [strokeCol, lw, alpha] of [['rgba(22, 12, 2, 0.85)', 4.5, 1], ['rgba(255, 196, 62, 1)', 2.2, pulse]]) {
        ctx.save();
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = lw;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        for (const k of reachKeys.keys()) {
          const [rx, ry] = k.split(',').map(Number);
          const X = ox + rx * c;
          const Y = oy + ry * ch;
          if (!inReach(rx - 1, ry)) { ctx.moveTo(X, Y); ctx.lineTo(X, Y + ch); }
          if (!inReach(rx + 1, ry)) { ctx.moveTo(X + c, Y); ctx.lineTo(X + c, Y + ch); }
          if (!inReach(rx, ry - 1)) { ctx.moveTo(X, Y); ctx.lineTo(X + c, Y); }
          if (!inReach(rx, ry + 1)) { ctx.moveTo(X, Y + ch); ctx.lineTo(X + c, Y + ch); }
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Attack or Stratagem target brackets
    const brackets = [
      ...(uiState.mode === 'attack' ? (uiState.attackTargets ?? []).map((u) => ({ x: u.x, y: u.y, fill: 'rgba(255, 72, 54, 0.34)', edge: '#ff705a' })) : []),
      ...(uiState.mode === 'stratagem' ? (uiState.stratTargets ?? []).map((u) => ({ x: u.x, y: u.y, fill: 'rgba(186, 126, 255, 0.34)', edge: '#d6a8ff' })) : []),
      ...(uiState.stratSplash ?? []).map((pt) => ({ x: pt.x, y: pt.y, fill: 'rgba(186, 126, 255, 0.20)', edge: '#b584eb' })),
    ];
    for (const bk of brackets) {
      const X = ox + bk.x * c;
      const Y = oy + bk.y * ch;
      const q = Math.min(c, ch) * 0.28;
      const pad = 3;
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = bk.fill;
      ctx.fillRect(X, Y, c, ch);
      ctx.globalAlpha = 1;
      for (const [col, lw] of [['rgba(20, 10, 4, 0.9)', 4.5], [bk.edge, 2.2]]) {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (const [ax, ay, sx, sy] of [
          [X + pad, Y + pad, 1, 1],
          [X + c - pad, Y + pad, -1, 1],
          [X + pad, Y + ch - pad, 1, -1],
          [X + c - pad, Y + ch - pad, -1, -1],
        ]) {
          ctx.moveTo(ax + sx * q, ay);
          ctx.lineTo(ax, ay);
          ctx.lineTo(ax, ay + sy * q);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2-Tile Manhattan Synergy Highlight Lines (sworn / lord_vassal / mentor / comrade + rival)
    const synLinks = uiState.synergyLinks ?? [];
    if (synLinks.length > 0 && sel) {
      for (const link of synLinks) {
        const x1 = ox + (link.fromX + 0.5) * c;
        const y1 = oy + (link.fromY + 0.5) * ch;
        const x2 = ox + (link.toX + 0.5) * c;
        const y2 = oy + (link.toY + 0.5) * ch;
        const isVertical = Math.abs(x2 - x1) < c * 0.35;
        const ctrlX = (x1 + x2) * 0.5 + (isVertical ? Math.max(24, c * 0.95) : 0);
        const ctrlY = (y1 + y2) * 0.5 - (isVertical ? 0 : Math.max(14, ch * 0.48));
        const col = SYNERGY_COLORS[link.type] ?? SYNERGY_COLORS.comrade;

        ctx.save();
        ctx.strokeStyle = 'rgba(14, 10, 6, 0.85)';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(ctrlX, ctrlY, x2, y2);
        ctx.stroke();

        ctx.strokeStyle = col;
        ctx.lineWidth = 2.4;
        ctx.setLineDash([7, 4]);
        ctx.lineDashOffset = -timeSec * 18;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(ctrlX, ctrlY, x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Midpoint bond badge on true Bezier apex (t=0.5)
        const apexX = 0.25 * x1 + 0.5 * ctrlX + 0.25 * x2;
        const apexY = 0.25 * y1 + 0.5 * ctrlY + 0.25 * y2;
        const badgeText = link.kind === 'rival'
          ? relationName('rival')
          : `${relationName(link.type)} +${link.bonus}%`;
        ctx.font = `700 ${Math.max(10, Math.round(ch * 0.27))}px "Noto Serif SC", serif`;
        const bwTag = ctx.measureText(badgeText).width + 10;
        const bhTag = Math.max(15, Math.round(ch * 0.38));
        const bx = (isVertical ? apexX + 6 : apexX - bwTag * 0.5);
        const by = apexY - bhTag * 0.5;
        ctx.fillStyle = 'rgba(18, 13, 8, 0.90)';
        ctx.fillRect(bx, by, bwTag, bhTag);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(bx, by, bwTag, bhTag);
        ctx.fillStyle = col;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + bwTag * 0.5, by + bhTag * 0.5 + 0.5);
        ctx.restore();
      }
    }

    // Shortest-path arrow & MP cost badge
    const pathPts = computeHoveredPath();
    if (pathPts.length >= 2) {
      const pts = pathPts.map((pt) => [ox + (pt.x + 0.5) * c, oy + (pt.y + 0.5) * ch]);
      const [ex, ey] = pts[pts.length - 1];
      const [pxPrev, pyPrev] = pts[pts.length - 2];
      const segLen = Math.hypot(ex - pxPrev, ey - pyPrev) || 1;
      const ux = (ex - pxPrev) / segLen;
      const uy = (ey - pyPrev) / segLen;
      const hd = Math.min(c, ch) * 0.38;
      pts[pts.length - 1] = [ex - ux * hd * 0.55, ey - uy * hd * 0.55];

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [col, lw, k] of [['rgba(24, 15, 4, 0.9)', Math.max(5, c * 0.17), 1.22], ['rgba(255, 240, 185, 0.98)', Math.max(2.4, c * 0.085), 1]]) {
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        pts.forEach(([px0, py0], i) => (i === 0 ? ctx.moveTo(px0, py0) : ctx.lineTo(px0, py0)));
        ctx.stroke();
        const [bx, by] = pts[pts.length - 1];
        const hw = hd * 0.48 * k;
        ctx.beginPath();
        ctx.moveTo(bx + ux * hd * k, by + uy * hd * k);
        ctx.lineTo(bx - uy * hw, by + ux * hw);
        ctx.lineTo(bx + uy * hw, by - ux * hw);
        ctx.closePath();
        ctx.fill();
      }
      const destNode = pathPts[pathPts.length - 1];
      const moveCost = uiState.reachable?.dist?.get(`${destNode.x},${destNode.y}`);
      if (moveCost != null) {
        const fsCost = Math.max(11, Math.round(ch * 0.34));
        const txt = `-${moveCost}`;
        ctx.font = `700 ${fsCost}px "Noto Serif SC", serif`;
        const tw = ctx.measureText(txt).width + 10;
        const bx = Math.round(ex - tw * 0.5) + 0.5;
        const by = Math.round(ey - ch * 0.45 - fsCost) + 0.5;
        ctx.fillStyle = 'rgba(20, 14, 8, 0.92)';
        ctx.fillRect(bx, by, tw, fsCost + 5);
        ctx.strokeStyle = '#d8b46a';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, tw, fsCost + 5);
        ctx.fillStyle = '#ffd966';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, bx + tw * 0.5, by + (fsCost + 5) * 0.5);
      }
      ctx.restore();
    }

    // Hovered cursor frame
    if (hoveredCell) {
      const X = ox + hoveredCell.x * c;
      const Y = oy + hoveredCell.y * ch;
      const q = Math.min(c, ch) * 0.28;
      ctx.save();
      ctx.strokeStyle = '#fff6d8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [ax, ay, sx, sy] of [
        [X, Y, 1, 1],
        [X + c, Y, -1, 1],
        [X, Y + ch, 1, -1],
        [X + c, Y + ch, -1, -1],
      ]) {
        ctx.moveTo(ax + sx * q, ay);
        ctx.lineTo(ax, ay);
        ctx.lineTo(ax, ay + sy * q);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Village lacquered signs under generals
    const fsV = Math.max(10, Math.round(ch * 0.34));
    ctx.save();
    ctx.font = `700 ${fsV}px "Noto Serif SC", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const v of field.map.villages ?? []) {
      const label = t(`reboot_war2d.village_sign_${v.kind}`);
      const wTag = Math.max(fsV + 6, Math.ceil(ctx.measureText(label).width) + 8);
      const hTag = fsV + 4;
      const vx = ox + v.x * c + 2;
      const vy = oy + v.y * ch + 2;
      const occupiedSelected = sel && sel.x === v.x && sel.y === v.y;
      ctx.fillStyle = occupiedSelected ? 'rgba(46, 30, 12, 0.94)' : 'rgba(12, 9, 5, 0.80)';
      ctx.fillRect(vx, vy, wTag, hTag);
      ctx.strokeStyle = occupiedSelected ? '#ffd870' : 'rgba(216, 180, 106, 0.88)';
      ctx.lineWidth = occupiedSelected ? 1.6 : 1;
      ctx.strokeRect(vx + 0.5, vy + 0.5, wTag - 1, hTag - 1);
      ctx.fillStyle = occupiedSelected ? '#fff2be' : '#f4e8cc';
      ctx.fillText(label, vx + wTag * 0.5, vy + hTag * 0.5 + 0.5);
    }
    ctx.restore();

    // Units (top to bottom) + full portrait cards (token mode) or sprite + compact plate (sprite mode)
    const units = getAliveUnits(field).slice().sort((a, b) => a.y - b.y || a.id - b.id);
    const ghostAlpha = 1 - terrainPeekAlpha * 0.78;
    const fsPlate = clamp(Math.round(c * 0.21), 9, 12);
    const padP = 2;
    const isTokenMode = uiState.unitStyle !== 'sprite';
    const plates = new Map();

    const cardPad = Math.max(1.5, Math.round(c * 0.055));
    const cardW = Math.max(8, c - cardPad * 2);
    const cardH = Math.max(8, ch - cardPad * 2);
    const cardRad = clamp(Math.round(cardW * 0.14), 2, 7);

    for (const u of units) {
      const off = gGame?.officers?.find((x) => x.id === u.officerId) ?? null;
      const oName = off ? officerName(off) : (u.officerKey ?? `#${u.officerId}`);
      const label = `${u.commander ? '\u2605' : ''}${oName}`;
      const isSelected = sel?.id === u.id;
      const isHovered = hoveredCell && hoveredCell.x === u.x && hoveredCell.y === u.y;
      const showDetail = isSelected || isHovered;

      if (isTokenMode) {
        const tx = Math.round(ox + u.x * c + cardPad) + 0.5;
        const ty = Math.round(oy + u.y * ch + cardPad) + 0.5;
        plates.set(u.id, {
          u,
          off,
          label,
          showDetail,
          w: cardW,
          hh: cardH,
          cx: tx + cardW * 0.5,
          foot: ty + cardH,
          X: tx,
          Y: ty,
          tx: 0,
          ty: 0,
        });
        continue;
      }

      ctx.font = `700 ${fsPlate}px "Noto Serif SC", serif`;
      const tw = ctx.measureText(label).width;
      const wP = Math.max(c * 0.76, tw + padP * 2 + 2);
      const barsH = 5;
      const hP = Math.round(fsPlate + padP * 2 + barsH);
      const cx = ox + (u.x + 0.5) * c;
      const foot = oy + (u.y + 0.62) * ch;
      const cellBot = oy + (u.y + 1) * ch;
      const baseAnchorY = Math.round(cellBot - hP - 1) + 0.5;
      plates.set(u.id, {
        u,
        off,
        label,
        showDetail,
        w: wP,
        hh: hP,
        cx,
        foot,
        X: Math.round(cx - wP * 0.5) + 0.5,
        Y: baseAnchorY,
        tx: 0,
        ty: 0,
      });
    }

    if (!isTokenMode) {
      // Only de-clutter plates if they actually collide in sprite mode
      const placed = [];
      const plateOrder = [...units].sort((a, b) => {
        const ap = (sel?.id === a.id ? 2 : plates.get(a.id).showDetail ? 1 : 0);
        const bp = (sel?.id === b.id ? 2 : plates.get(b.id).showDetail ? 1 : 0);
        return bp - ap || b.y - a.y || a.x - b.x;
      });
      for (const u of plateOrder) {
        const p = plates.get(u.id);
        for (let k = 0; k < 4; k++) {
          const hit = placed.find((r) => Math.abs(r.x - p.cx) < (r.w + p.w) * 0.5 - 1 && (p.Y + p.ty) < r.y + r.hh - 1 && (p.Y + p.ty + p.hh) > r.y + 1);
          if (!hit) break;
          p.ty = hit.y - p.hh - 2 - p.Y;
        }
        placed.push({ x: p.cx, y: p.Y + p.ty, w: p.w, hh: p.hh });
      }
    }

    const plateDrawOrder = [...units].sort((a, b) => (sel?.id === a.id ? 1 : 0) - (sel?.id === b.id ? 1 : 0) || a.y - b.y || a.id - b.id);
    plateRects.length = 0;
    const unitThinMap = new Map();
    const hovBox = hoveredCell ? { x: ox + hoveredCell.x * c, y: oy + hoveredCell.y * ch, w: c, h: ch } : null;
    const rectsOverlap = (a, b) => a.x < b.x + b.w - 1 && a.x + a.w > b.x + 1 && a.y < b.y + b.h - 1 && a.y + a.h > b.y + 1;

    for (const u of plateDrawOrder) {
      const p = plates.get(u.id);
      if (isTokenMode) {
        plateRects.push({ id: u.id, x: p.X, y: p.Y, w: p.w, h: p.hh, hp: clamp(u.hp / 100, 0, 1) });
        unitThinMap.set(u.id, 1);
        continue;
      }
      const sh = plateShift.get(u.id) ?? { x: 0, y: 0 };
      plateShift.set(u.id, sh);
      sh.x += (p.tx - sh.x) * ease;
      sh.y += (p.ty - sh.y) * ease;
      p.headX = p.cx;
      p.headY = oy + (u.y + 0.56) * ch;
      p.cx += Math.round(sh.x);
      p.X += Math.round(sh.x);
      p.Y += Math.round(sh.y);
      p.up = -Math.round(sh.y);
      plateRects.push({ id: u.id, x: p.X, y: p.Y, w: p.w, h: p.hh, hp: clamp(u.hp / 100, 0, 1) });

      let thin = 1;
      if (hovBox && (u.x !== hoveredCell.x || u.y !== hoveredCell.y)) {
        const spriteH = c * 0.60 * (u.commander ? 1.05 : 0.94);
        const bodyRect = { x: ox + (u.x + 0.5) * c - c * 0.34, y: p.foot - spriteH, w: c * 0.68, h: spriteH };
        const plateBox = { x: p.X, y: p.Y, w: p.w, h: p.hh };
        if (rectsOverlap(bodyRect, hovBox) || rectsOverlap(plateBox, hovBox)) {
          thin = 0.28;
        }
      }
      unitThinMap.set(u.id, thin);
    }

    // Draw unit cards (portrait cards in token mode) or sprite figures
    for (const u of units) {
      const cx = ox + (u.x + 0.5) * c;
      const foot = oy + (u.y + 0.62) * ch;
      const style = SIDE_STYLE[u.side] ?? SIDE_STYLE.att;
      const isSelected = sel?.id === u.id;
      const isHovered = hoveredCell && hoveredCell.x === u.x && hoveredCell.y === u.y;
      const thin = unitThinMap.get(u.id) ?? 1;
      const p = plates.get(u.id);

      ctx.save();
      if (isTokenMode) {
        const tx = p.X;
        const ty = p.Y;
        const tw = p.w;
        const th = p.hh;
        const cap = p.off ? Math.max(1000, troopCap(gGame, p.off)) : 5000;
        const troopFrac = clamp(u.soldiers / cap, 0, 1);
        const hpFrac = clamp(u.hp / 100, 0, 1);

        if (isSelected) {
          ctx.strokeStyle = `rgba(255, 236, 162, ${0.60 + 0.40 * Math.sin(timeSec * 5)})`;
          ctx.lineWidth = 2.6;
          traceRoundedRect(ctx, tx - 2.5, ty - 2.5, tw + 5, th + 5, cardRad + 2);
          ctx.stroke();
        }
        if ((u.qimenDays ?? 0) > 0) {
          ctx.strokeStyle = '#c578ff';
          ctx.lineWidth = Math.max(2, c * 0.055);
          ctx.setLineDash([Math.max(4, tw * 0.14), Math.max(3, tw * 0.09)]);
          ctx.lineDashOffset = -timeSec * c * 0.22;
          traceRoundedRect(ctx, tx - 4, ty - 4, tw + 8, th + 8, cardRad + 3);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if ((u.holdDays ?? 0) > 0) {
          ctx.strokeStyle = '#ffc860';
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 3]);
          traceRoundedRect(ctx, tx - 3.5, ty - 3.5, tw + 7, th + 7, cardRad + 2.5);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        ctx.globalAlpha = ghostAlpha;

        // Card drop shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.50)';
        traceRoundedRect(ctx, tx + 1.5, ty + 2, tw, th, cardRad);
        ctx.fill();

        // Clipped full portrait card center
        ctx.save();
        traceRoundedRect(ctx, tx + 1, ty + 1, Math.max(4, tw - 2), Math.max(4, th - 2), Math.max(1, cardRad - 1));
        ctx.clip();

        ctx.fillStyle = style.dark;
        ctx.fillRect(tx, ty, tw, th);

        const faceImg = getUnitFaceImg(p.off);
        if (faceImg) {
          const iw = faceImg.naturalWidth || faceImg.width;
          const ih = faceImg.naturalHeight || faceImg.height;
          const sq = Math.min(iw, ih);
          const sx = (iw - sq) * 0.5;
          const sy = Math.max(0, (ih - sq) * 0.10);
          ctx.drawImage(faceImg, sx, sy, sq, sq, tx + 1, ty + 1, tw - 2, th - 2);
        } else {
          if (typeof ctx.createLinearGradient === 'function') {
            const bg = ctx.createLinearGradient(tx, ty, tx, ty + th);
            bg.addColorStop(0, style.primary);
            bg.addColorStop(1, style.dark);
            ctx.fillStyle = bg;
          } else {
            ctx.fillStyle = style.primary;
          }
          ctx.fillRect(tx, ty, tw, th);
          const glyph = extractOfficerSurname(p.off, u.officerKey, true);
          ctx.fillStyle = '#fff5d8';
          ctx.font = `700 ${Math.max(10, Math.round(tw * 0.42))}px "Noto Serif SC", serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(glyph, tx + tw * 0.5, ty + th * 0.5 + 1);
        }

        // Subtle dark lower edge gradient so army badge & bars stay legible without covering the face
        if (typeof ctx.createLinearGradient === 'function') {
          const vig = ctx.createLinearGradient(tx, ty + th * 0.65, tx, ty + th);
          vig.addColorStop(0, 'rgba(10, 7, 4, 0)');
          vig.addColorStop(1, 'rgba(10, 7, 4, 0.76)');
          ctx.fillStyle = vig;
          ctx.fillRect(tx, ty + th * 0.65, tw, th * 0.35);
        }
        ctx.restore();

        // Multi-ring lacquer border
        traceRoundedRect(ctx, tx, ty, tw, th, cardRad);
        ctx.strokeStyle = 'rgba(8, 6, 4, 0.85)';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.strokeStyle = isSelected ? '#ffe492' : (isHovered ? '#fff2c4' : style.primary);
        ctx.lineWidth = isSelected ? 2.2 : 1.6;
        ctx.stroke();

        ctx.save();
        ctx.globalAlpha *= 0.68;
        traceRoundedRect(ctx, tx + 1.2, ty + 1.2, Math.max(2, tw - 2.4), Math.max(2, th - 2.4), Math.max(1, cardRad - 1));
        ctx.strokeStyle = isSelected ? '#fff2be' : style.rim;
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.restore();

        if (tw >= 20) {
          // Top-left corner surname badge
          const surname = extractOfficerSurname(p.off, u.officerKey, tw < 40);
          const fsSur = clamp(Math.round(tw * 0.25), 8, 13);
          ctx.font = `700 ${fsSur}px "Noto Serif SC", serif`;
          const bwS = Math.max(fsSur + 3, Math.ceil(ctx.measureText(surname).width) + 4);
          const bhS = fsSur + 3;
          const sxBox = tx + 1.5;
          const syBox = ty + 1.5;
          traceRoundedRect(ctx, sxBox, syBox, bwS, bhS, 2);
          ctx.fillStyle = 'rgba(14, 10, 6, 0.90)';
          ctx.fill();
          ctx.strokeStyle = u.commander ? '#ffd972' : style.rim;
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = u.commander ? '#ffe694' : '#fff6dd';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(surname, sxBox + bwS * 0.5, syBox + bhS * 0.5 + 0.5);

          // Top-right subtle commander star pip
          if (u.commander && tw >= 24) {
            const fsStar = clamp(Math.round(tw * 0.20), 8, 11);
            ctx.font = `700 ${fsStar}px "Noto Serif SC", serif`;
            ctx.textAlign = 'right';
            ctx.textBaseline = 'top';
            ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
            ctx.fillText('\u2605', tx + tw - 1.5, ty + 2.5);
            ctx.fillStyle = '#ffe066';
            ctx.fillText('\u2605', tx + tw - 2, ty + 2);
          }

          // Bottom-right corner army-type badge
          const armyKey = (u.army === 'mountain' || u.army === 'water') ? u.army : 'plain';
          const armyTxt = t(`reboot_war2d.army_short_${armyKey}`);
          const aStyle = ARMY_BADGE_STYLE[armyKey];
          const fsArmy = clamp(Math.round(tw * 0.23), 8, 12);
          ctx.font = `700 ${fsArmy}px "Noto Serif SC", serif`;
          const bwA = Math.max(fsArmy + 3, Math.ceil(ctx.measureText(armyTxt).width) + 4);
          const bhA = fsArmy + 3;
          const axBox = tx + tw - bwA - 1.5;
          const ayBox = ty + th - bhA - 1.5;
          traceRoundedRect(ctx, axBox, ayBox, bwA, bhA, 2);
          ctx.fillStyle = aStyle.bg;
          ctx.fill();
          ctx.strokeStyle = aStyle.border;
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = aStyle.text;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(armyTxt, axBox + bwA * 0.5, ayBox + bhA * 0.5 + 0.5);

          // Bottom-left compact dual bars (troops & HP)
          const barX = tx + 2.5;
          const barW = Math.max(4, tw - bwA - 6);
          const barY = ty + th - 6.5;
          ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
          ctx.fillRect(barX, barY, barW, 2);
          ctx.fillStyle = style.rim;
          ctx.fillRect(barX, barY, Math.max(1, barW * troopFrac), 2);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
          ctx.fillRect(barX, barY + 3, barW, 2);
          ctx.fillStyle = hpFrac <= 0.35 ? '#ff7658' : '#e8b648';
          ctx.fillRect(barX, barY + 3, Math.max(1, barW * hpFrac), 2);
        } else if (tw >= 10) {
          const barX = tx + 1.5;
          const barW = Math.max(3, tw - 3);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
          ctx.fillRect(barX, ty + th - 3, barW, 2);
          ctx.fillStyle = style.rim;
          ctx.fillRect(barX, ty + th - 3, Math.max(1, barW * troopFrac), 2);
        }

        ctx.restore();
        continue;
      }

      if (isSelected) {
        ctx.strokeStyle = `rgba(255, 240, 178, ${(0.55 + 0.45 * Math.sin(timeSec * 5)) * thin})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(cx, foot + c * 0.02, c * 0.42, c * 0.16, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Lacquered disc rim
      ctx.globalAlpha = (1 - terrainPeekAlpha * 0.5) * thin;
      ctx.fillStyle = style.primary;
      ctx.beginPath();
      ctx.ellipse(cx, foot + c * 0.02, c * 0.38, c * 0.14, 0, 0, Math.PI * 2);
      ctx.globalAlpha *= 0.34;
      ctx.fill();
      ctx.globalAlpha = (1 - terrainPeekAlpha * 0.3) * thin;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.58)';
      ctx.lineWidth = Math.max(2.5, c * 0.075);
      ctx.stroke();
      ctx.strokeStyle = style.primary;
      ctx.lineWidth = Math.max(1.8, c * 0.05);
      ctx.stroke();
      ctx.strokeStyle = style.rim;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, foot + c * 0.02, c * 0.38, c * 0.14, 0, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();

      // Qimen dashed array ring / Hold status rings
      if ((u.qimenDays ?? 0) > 0) {
        ctx.strokeStyle = '#c578ff';
        ctx.lineWidth = Math.max(2.2, c * 0.065);
        ctx.setLineDash([c * 0.14, c * 0.08]);
        ctx.lineDashOffset = -timeSec * c * 0.22;
        ctx.beginPath();
        ctx.ellipse(cx, foot + c * 0.02, c * 0.50, c * 0.19, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if ((u.holdDays ?? 0) > 0) {
        ctx.strokeStyle = '#ffc860';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.ellipse(cx, foot + c * 0.02, c * 0.46, c * 0.18, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Cell-contained sprite or crisp heraldic fallback badge
      const spImg = pickSpriteForUnit(u);
      ctx.globalAlpha = ghostAlpha * thin;
      if (spImg) {
        const shSprite = c * 0.60 * (u.commander ? 1.05 : 0.94);
        const sw = shSprite * spImg.width / spImg.height;
        ctx.drawImage(spImg, cx - sw * 0.5, foot - shSprite + c * 0.01, sw, shSprite);
      } else {
        const rad = c * 0.28;
        const badgeY = foot - c * 0.34;
        ctx.fillStyle = style.primary;
        ctx.beginPath();
        ctx.arc(cx, badgeY, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#ffe89c' : style.rim;
        ctx.lineWidth = 2;
        ctx.stroke();
        const glyph = [...officerName(p?.off ?? u.officerKey).trim()][0] ?? '?';
        ctx.fillStyle = '#fff8e0';
        ctx.font = `700 ${Math.round(c * 0.32)}px "Noto Serif SC", serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(glyph, cx, badgeY + 1);
      }
      ctx.restore();
    }

    // Draw external unit nameplates last in sprite mode
    if (!isTokenMode) {
      ctx.save();
      for (const u of plateDrawOrder) {
        const p = plates.get(u.id);
        if (!p) continue;
        const thin = unitThinMap.get(u.id) ?? 1;
        const alphaP = (1 - terrainPeekAlpha) * thin;
        if (alphaP < 0.04) continue;
        const style = SIDE_STYLE[u.side] ?? SIDE_STYLE.att;
        ctx.globalAlpha = alphaP;

        if (p.up > 6) {
          ctx.strokeStyle = style.rim;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(Math.round(p.cx) + 0.5, p.Y + p.hh);
          ctx.lineTo(Math.round(p.headX) + 0.5, p.headY);
          ctx.stroke();
        }

        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.fillRect(p.X + 1.5, p.Y + 2, p.w, p.hh);
        ctx.fillStyle = 'rgba(18, 13, 8, 0.90)';
        ctx.fillRect(p.X, p.Y, p.w, p.hh);
        ctx.strokeStyle = sel?.id === u.id ? 'rgba(255, 226, 150, 0.98)' : 'rgba(198, 162, 98, 0.80)';
        ctx.lineWidth = sel?.id === u.id ? 1.8 : 1;
        ctx.strokeRect(p.X, p.Y, p.w, p.hh);

        ctx.font = `700 ${fsPlate}px "Noto Serif SC", serif`;
        ctx.fillStyle = '#f6ebd2';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.label, p.cx, p.Y + padP + fsPlate * 0.5);

        // Dual bars (troops vs cap/10k, HP vs 100)
        const bx = p.X + padP;
        const bwBar = p.w - padP * 2;
        const by = p.Y + padP + fsPlate + 1;
        const cap = p.off ? Math.max(1000, troopCap(gGame, p.off)) : 5000;
        const troopFrac = clamp(u.soldiers / cap, 0, 1);
        const hpFrac = clamp(u.hp / 100, 0, 1);

        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fillRect(bx, by, bwBar, 2);
        ctx.fillStyle = style.rim;
        ctx.fillRect(bx, by, Math.max(1, bwBar * troopFrac), 2);

        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fillRect(bx, by + 3, bwBar, 2);
        ctx.fillStyle = hpFrac <= 0.35 ? '#ff7658' : '#e8b648';
        ctx.fillRect(bx, by + 3, Math.max(1, bwBar * hpFrac), 2);
      }
      ctx.restore();
    }

    // Pure-2D Weather & 4-Way Wind Particles
    const wType = field.weather ?? 'clear';
    const wDir = WIND_VEC[field.windDir ?? 'E'] ?? WIND_VEC.E;
    if (wType === 'rain') {
      ctx.save();
      ctx.strokeStyle = 'rgba(205, 224, 244, 0.38)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (const d of drift.rain) {
        const y = ((d.y + timeSec * (1.45 + d.z * 0.5)) % 1) * viewH;
        const x = ((d.x + timeSec * 0.14 * wDir.dx + 10) % 1) * viewW;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 4 * wDir.dx - 2, y - 13 * d.z);
      }
      ctx.stroke();
      ctx.restore();
    } else if (wType === 'snow') {
      ctx.save();
      ctx.fillStyle = 'rgba(244, 248, 255, 0.65)';
      for (const d of drift.snow) {
        const y = ((d.y + timeSec * (0.14 + d.z * 0.08)) % 1) * viewH;
        const x = ((d.x + Math.sin(timeSec + d.p) * 0.015 + timeSec * 0.04 * wDir.dx + 10) % 1) * viewW;
        ctx.beginPath();
        ctx.arc(x, y, 1.5 + d.z * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (wType === 'gale') {
      ctx.save();
      ctx.strokeStyle = 'rgba(232, 220, 178, 0.25)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (const d of drift.wind) {
        const x = ((d.x + timeSec * (0.48 * (wDir.dx || 0.8)) + 20) % 1) * viewW;
        const y = ((d.y + timeSec * (0.48 * (wDir.dy || 0.2)) + 20) % 1) * viewH;
        ctx.moveTo(x, y);
        ctx.lineTo(x + (wDir.dx || 0.8) * 26 * d.z, y + (wDir.dy || 0.2) * 26 * d.z);
      }
      ctx.stroke();
      ctx.restore();
    } else if (wType === 'cloudy') {
      ctx.save();
      ctx.fillStyle = 'rgba(18, 22, 28, 0.08)';
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.restore();
    }

    // Transient floating popups
    for (let i = fxPopups.length - 1; i >= 0; i--) {
      const fx = fxPopups[i];
      fx.age += dt;
      if (fx.age >= fx.ttl) {
        fxPopups.splice(i, 1);
        continue;
      }
      const p = clamp(fx.age / fx.ttl, 0, 1);
      const px0 = ox + (fx.x + 0.5) * c;
      const py0 = oy + (fx.y + 0.25) * ch - p * ch * 0.8;
      ctx.save();
      ctx.globalAlpha = 1 - p * p;
      ctx.font = `700 ${Math.max(12, Math.round(ch * 0.36))}px "Noto Serif SC", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.fillText(fx.text, px0 + 1, py0 + 1);
      ctx.fillStyle = fx.color ?? '#ffd966';
      ctx.fillText(fx.text, px0, py0);
      ctx.restore();
    }
  }

  function frameLoop(ts) {
    if (destroyed) return;
    const now = ts * 0.001;
    const dt = lastFrameTs > 0 ? Math.min(0.05, Math.max(0.001, now - lastFrameTs)) : 0.016;
    lastFrameTs = now;
    drawFrame(dt);
    if (typeof win?.requestAnimationFrame === 'function') {
      rafId = win.requestAnimationFrame(frameLoop);
    }
  }

  // Mouse & Touch Interaction (pan/pinch/hover/click)
  const pointers = new Map();
  let dragStart = null;
  let dragged = false;
  let pinchStart = null;

  function onPointerDown(ev) {
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    cv.setPointerCapture?.(ev.pointerId);
    if (pointers.size === 1) {
      dragStart = { x: ev.clientX, y: ev.clientY, panX: camera.panX, panY: camera.panY };
      dragged = false;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchStart = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        midX: (a.x + b.x) * 0.5,
        midY: (a.y + b.y) * 0.5,
        zoom: camera.zoom,
      };
      dragged = true;
    }
  }

  function onPointerMove(ev) {
    if (pointers.has(ev.pointerId)) {
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pointers.size === 2 && pinchStart) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        if (pinchStart.dist > 10) {
          setZoom(pinchStart.zoom * (d / pinchStart.dist), mx, my);
        }
        return;
      }
      if (dragStart && pointers.size === 1) {
        const dx = ev.clientX - dragStart.x;
        const dy = ev.clientY - dragStart.y;
        if (Math.hypot(dx, dy) > 6) dragged = true;
        if (dragged) {
          camera.panX = dragStart.panX + dx;
          camera.panY = dragStart.panY + dy;
          placeBoard();
          return;
        }
      }
    }
    const hitId = hitTestPlate(ev.clientX, ev.clientY);
    const hitU = hitId != null ? getAliveUnits(field).find((u) => u.id === hitId) : null;
    const cell = hitU ? { x: hitU.x, y: hitU.y } : clientToCell(ev.clientX, ev.clientY);
    if (cell?.x !== hoveredCell?.x || cell?.y !== hoveredCell?.y) {
      hoveredCell = cell;
      callbacks.onHoverCell?.(cell);
    }
  }

  function onPointerUp(ev) {
    const wasTap = pointers.size === 1 && !dragged;
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinchStart = null;
    if (pointers.size === 0) dragStart = null;
    if (wasTap) {
      const hitUnitId = hitTestPlate(ev.clientX, ev.clientY);
      const hitU = hitUnitId != null ? getAliveUnits(field).find((u) => u.id === hitUnitId) : null;
      const cell = hitU ? { x: hitU.x, y: hitU.y, hitUnitId } : clientToCell(ev.clientX, ev.clientY);
      hoveredCell = cell ? { x: cell.x, y: cell.y } : null;
      if (cell) callbacks.onClickCell?.(cell, ev);
    }
  }

  function onWheel(ev) {
    ev.preventDefault?.();
    const factor = Math.exp(-ev.deltaY * 0.0012);
    setZoom(camera.zoom * factor, ev.clientX, ev.clientY);
  }

  cv.addEventListener('pointerdown', onPointerDown);
  cv.addEventListener('pointermove', onPointerMove);
  cv.addEventListener('pointerup', onPointerUp);
  cv.addEventListener('pointercancel', onPointerUp);
  cv.addEventListener('wheel', onWheel, { passive: false });
  win?.addEventListener?.('resize', updateMetrics);

  prewarmUnitFaces();
  updateMetrics();
  focusTacticalView();
  drawFrame(0.016);
  if (typeof win?.requestAnimationFrame === 'function') {
    rafId = win.requestAnimationFrame(frameLoop);
  }

  return {
    canvas: cv,
    setInsets(next) {
      insets = { ...insets, ...(next ?? {}) };
      placeBoard();
    },
    syncState(next) {
      uiState = { ...uiState, ...(next ?? {}) };
    },
    triggerFx({ x, y, text, color = '#ffd966', ttl = 1.6 }) {
      fxPopups.push({ x, y, text: String(text), color, ttl, age: 0 });
    },
    refreshLocale() {
      cv.setAttribute('aria-label', t('reboot_war2d.aria_board'));
    },
    fitBoard,
    focusTacticalView,
    centerOnCell,
    panBy,
    setZoom,
    hitTestPlate,
    clientToCell,
    cellToClient,
    getLayout: () => ({ box: { ...box }, cellPx: box.cw, plateRects: [...plateRects], viewW, viewH }),
    getCamera: () => ({ ...camera }),
    setHoveredCell(cell) {
      hoveredCell = cell ? { x: cell.x, y: cell.y } : null;
      callbacks.onHoverCell?.(hoveredCell);
    },
    getUnitAt: (x, y) => getUnitAt(field, x, y),
    renderNow: () => drawFrame(0.016),
    destroy() {
      destroyed = true;
      if (rafId != null) win?.cancelAnimationFrame?.(rafId);
      cv.removeEventListener('pointerdown', onPointerDown);
      cv.removeEventListener('pointermove', onPointerMove);
      cv.removeEventListener('pointerup', onPointerUp);
      cv.removeEventListener('pointercancel', onPointerUp);
      cv.removeEventListener('wheel', onWheel);
      win?.removeEventListener?.('resize', updateMetrics);
      if (cv.parentNode) cv.parentNode.removeChild(cv);
    },
  };
}
